import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { challenges, questions, studies, studyAudit, versions } from '@logina/db/study';
import { studyFirestore, studyLiveConfig, uniqueStudyId } from '@logina/test-utils';
import { getApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importStudy } from '../../study/import.js';

const fixtures = fileURLToPath(new URL('../../study/fixtures/', import.meta.url));
const synthetic = JSON.parse(readFileSync(join(fixtures, 'study.synthetic.json'), 'utf8'));
const VERSION: string = synthetic.config.version;
const dir = mkdtempSync(join(tmpdir(), 'study-import-'));
const studyIds: string[] = [];

/** A bundle file under its own study ID and asset folder, so no test touches another's objects. */
function bundleFile(change: (bundle: typeof synthetic) => void = () => {}) {
  const studyId = uniqueStudyId();
  studyIds.push(studyId);
  const asset = `${studyId}/synthetic-chart.svg`;
  const bundle = structuredClone(synthetic);
  for (const q of bundle.questions) for (const e of q.evidence) if (e.assetUrl) e.assetUrl = asset;
  change(bundle);
  const file = join(dir, `${studyId}.json`);
  const write = () => writeFileSync(file, JSON.stringify(bundle));
  write();
  return { studyId, asset, bundle, write, file };
}

const lines: string[] = [];
const run = (file: string, studyId: string, ...extra: string[]) =>
  importStudy(['--file', file, '--assets', join(fixtures, 'assets'), '--study-id', studyId, ...extra], env(), (line) => lines.push(line));
const confirm = ['--operator', 'tester', '--confirm'];
const env = () => {
  const config = studyLiveConfig();
  return {
    STUDY_PROJECT_ID: config.projectId,
    STUDY_DATABASE_ID: config.databaseId,
    STUDY_IDENTITY_DATABASE_ID: config.identityDatabaseId,
    STUDY_CONTENT_BUCKET: config.bucket,
  };
};
const bucket = () => getStorage(getApp('logina-study-tests')).bucket(studyLiveConfig().bucket);
const exists = async (object: string) => (await bucket().file(object).exists())[0];
const audits = async (studyId: string) =>
  (await studyFirestore().identityDb.collection('studyAudit').where('studyId', '==', studyId).get()).docs;

describe('pnpm study:import', () => {
  beforeAll(() => void studyFirestore());
  afterAll(async () => {
    const { db } = studyFirestore();
    for (const studyId of studyIds) {
      await db.recursiveDelete(studies.ref(db, studyId));
      for (const audit of await audits(studyId)) await audit.ref.delete();
      await bucket().deleteFiles({ prefix: `${studyId}/` });
    }
    rmSync(dir, { recursive: true, force: true });
  });

  it('B-03.3 import --confirm --study-id <uniqueStudyId()> writes the version, 6 questions and 14 challenges; without --confirm it writes nothing', async () => {
    const { db } = studyFirestore();
    const { studyId, file, asset } = bundleFile();

    await run(file, studyId);
    expect(await versions.get(db, [studyId, VERSION])).toBeNull();
    expect(await studies.get(db, [studyId])).toBeNull();
    expect(await exists(asset)).toBe(false);
    expect(await audits(studyId)).toHaveLength(0);
    expect(lines.join('\n')).toContain('Dry run');

    await run(file, studyId, ...confirm, '--activate');
    const stored = (await versions.get(db, [studyId, VERSION]))!;
    expect(stored).toMatchObject({ importedBy: 'tester', isSynthetic: true, status: 'DRAFT', config: { studyId } });
    expect(stored.questionIds).toHaveLength(6);
    expect(stored.challengeIds).toHaveLength(14);
    for (const id of stored.questionIds) expect(await questions.get(db, [studyId, VERSION, id])).not.toBeNull();
    for (const id of stored.challengeIds) expect(await challenges.get(db, [studyId, VERSION, id])).not.toBeNull();
    expect(await studies.get(db, [studyId])).toMatchObject({ studyId, activeVersion: VERSION });
    expect(await exists(asset)).toBe(true);
    const [audit, ...more] = await audits(studyId);
    expect(more).toHaveLength(0);
    expect(await studyAudit.get(studyFirestore().identityDb, [audit!.id])).toMatchObject({
      actor: 'tester',
      command: 'study:import',
      counts: { questions: 6, challenges: 14 },
    });
  }, 90_000);

  it('B-03.4 re-import of the same bundle is a no-op; a changed bundle with the same version is refused', async () => {
    const { db } = studyFirestore();
    const source = bundleFile();
    await run(source.file, source.studyId, ...confirm);
    expect(await studies.get(db, [source.studyId])).toBeNull();
    const ref = versions.ref(db, source.studyId, VERSION);
    const first = (await ref.get()).updateTime!;

    await bucket().file(source.asset).delete();
    await run(source.file, source.studyId, ...confirm);
    expect((await ref.get()).updateTime!.isEqual(first)).toBe(true);
    expect(await exists(source.asset)).toBe(true);
    expect(await audits(source.studyId)).toHaveLength(1);

    source.bundle.questions[0].explanation += ' changed';
    source.write();
    await expect(run(source.file, source.studyId, ...confirm)).rejects.toThrow(/different content/);
    expect((await ref.get()).updateTime!.isEqual(first)).toBe(true);
  }, 90_000);

  it('B-03.5 a non-synthetic bundle without --approved-ref is refused', async () => {
    const { db } = studyFirestore();
    const real = bundleFile((bundle) => void (bundle.config.isSynthetic = false));
    await expect(run(real.file, real.studyId, ...confirm)).rejects.toThrow(/--approved-ref/);
    expect(await versions.get(db, [real.studyId, VERSION])).toBeNull();
    expect(await exists(real.asset)).toBe(false);
  });

  it('B-03.3 a broken bundle, a missing asset file or a study ID outside test- writes nothing', async () => {
    const { db } = studyFirestore();
    const broken = bundleFile((bundle) => void (bundle.config.questionCount = 7));
    await expect(run(broken.file, broken.studyId, ...confirm)).rejects.toThrow(/bank smaller/);
    const missing = bundleFile((bundle) => {
      for (const q of bundle.questions) for (const e of q.evidence) if (e.assetUrl) e.assetUrl = 'x/not-there.svg';
    });
    await expect(run(missing.file, missing.studyId, ...confirm)).rejects.toThrow(/not-there\.svg/);
    await expect(run(broken.file, 'logina-study', ...confirm)).rejects.toThrow(/test-/);
    await expect(run(broken.file, broken.studyId, '--confirm')).rejects.toThrow(/--operator/);
    for (const { studyId } of [broken, missing]) expect(await versions.get(db, [studyId, VERSION])).toBeNull();
  });

  it('B-03.4 an asset object that already holds other bytes is never overwritten', async () => {
    const source = bundleFile();
    await bucket().file(source.asset).save('<svg/>', { resumable: false });
    await expect(run(source.file, source.studyId, ...confirm)).rejects.toThrow(/already holds different bytes/);
    const [bytes] = await bucket().file(source.asset).download();
    expect(bytes.toString()).toBe('<svg/>');
  });

  it('B-03.5 refuses a project that is not the research project', async () => {
    const { studyId, file } = bundleFile();
    await expect(
      importStudy(['--file', file, '--assets', fixtures, '--study-id', studyId], { ...env(), STUDY_PROJECT_ID: 'logina-dev' }, () => {}),
    ).rejects.toThrow(/STUDY_PROJECT_ID/);
  });
});
