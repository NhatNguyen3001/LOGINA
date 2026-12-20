import { readFileSync } from 'node:fs';
import { StudyBundle } from '@logina/contracts/study/internal';
import { challenges, questions, runStudyTx, studies, versions } from '@logina/db/study';
import { studyFirestore, uniqueStudyId } from '@logina/test-utils';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { contentHashOf, StudyContentCache } from '../../src/study/content-cache.js';

const bundle = StudyBundle.parse(
  JSON.parse(readFileSync(new URL('../../../../tools/study/fixtures/study.synthetic.json', import.meta.url), 'utf8')),
);
const VERSION = bundle.config.version;
const studyIds: string[] = [];

/** Writes a version the way the importer lays it out. */
async function seed(contentHash = contentHashOf(bundle)) {
  const { db } = studyFirestore();
  const studyId = uniqueStudyId();
  studyIds.push(studyId);
  await runStudyTx(db, async (tx) => {
    versions.create(tx, db, [studyId, VERSION], {
      config: bundle.config,
      texts: bundle.texts,
      questionIds: bundle.questions.map((q) => q.questionId),
      challengeIds: bundle.challenges.map((c) => c.challengeId),
      contentHash,
      isSynthetic: true,
      status: 'DRAFT',
      importedAt: '2026-12-14T08:00:00.000Z',
      importedBy: 'test',
    });
    for (const q of bundle.questions) questions.create(tx, db, [studyId, VERSION, q.questionId], q);
    for (const c of bundle.challenges) challenges.create(tx, db, [studyId, VERSION, c.challengeId], c);
  });
  return studyId;
}

describe('StudyContentCache', () => {
  let studyId: string;
  beforeAll(async () => {
    studyId = await seed();
  }, 60_000);
  afterAll(async () => {
    const { db } = studyFirestore();
    for (const id of studyIds) await db.recursiveDelete(studies.ref(db, id));
  });

  it('B-03.6 loads a version once and serves it from memory', async () => {
    const { db } = studyFirestore();
    const getAll = vi.spyOn(db, 'getAll');
    const cache = new StudyContentCache(db);
    const [first, second] = await Promise.all([cache.getVersion(studyId, VERSION), cache.getVersion(studyId, VERSION)]);
    expect(second).toBe(first);
    const reads = getAll.mock.calls.length;
    expect(await cache.getVersion(studyId, VERSION)).toBe(first);
    expect(getAll).toHaveBeenCalledTimes(reads);
    expect(first.questions.map((q) => q.questionId)).toEqual(bundle.questions.map((q) => q.questionId).sort());
    expect(first.challenges).toHaveLength(14);
    expect(contentHashOf(first)).toBe(contentHashOf(bundle));
    getAll.mockRestore();
  });

  it('B-03.6 the cache refuses a version whose stored contentHash does not match', async () => {
    const { db } = studyFirestore();
    const wrong = await seed('0'.repeat(64));
    const cache = new StudyContentCache(db);
    await expect(cache.getVersion(wrong, VERSION)).rejects.toMatchObject({ code: 'INTERNAL', status: 500 });
    await expect(cache.getVersion(wrong, VERSION)).rejects.toMatchObject({ code: 'INTERNAL' });
  }, 60_000);

  it('B-03.6 the cache refuses a version with a missing question', async () => {
    const { db } = studyFirestore();
    const broken = await seed();
    await questions.ref(db, broken, VERSION, 'q1-bus').delete();
    await expect(new StudyContentCache(db).getVersion(broken, VERSION)).rejects.toMatchObject({ code: 'INTERNAL' });
  }, 60_000);

  it('B-03.6 a version that does not exist is RESOURCE_NOT_FOUND', async () => {
    const cache = new StudyContentCache(studyFirestore().db);
    await expect(cache.getVersion(studyId, 'no-such-version')).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  });

  it('B-03.6 keeps at most 4 versions and drops the least recently used', async () => {
    const load = vi.fn(async (id: string) => ({ id }) as never);
    const cache = new StudyContentCache(studyFirestore().db, load);
    const ask = (id: string) => cache.getVersion(id, VERSION);
    for (const id of ['a', 'b', 'c', 'd', 'a', 'e']) await ask(id);
    expect(load).toHaveBeenCalledTimes(5);
    await ask('a');
    await ask('b');
    expect(load.mock.calls.map(([id]) => id)).toEqual(['a', 'b', 'c', 'd', 'e', 'b']);
  });
});
