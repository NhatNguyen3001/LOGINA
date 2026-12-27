import { randomUUID } from 'node:crypto';
import { CompletionRes, SessionRes } from '@logina/contracts/study';
import { studyControls } from '@logina/db/study';
import { studyFirestore } from '@logina/test-utils';
import { afterAll, describe, expect, it } from 'vitest';
import { fixture, NOW, studyHarness } from '../../../apps/api/test/study/helpers.js';
import { setCollection } from '../../study/collection.js';

const harness = studyHarness();
const { newUid, create, send, get } = harness;
const lines: string[] = [];
const run = (...argv: string[]) =>
  setCollection(
    argv,
    { STUDY_PROJECT_ID: 'logina-research', STUDY_DATABASE_ID: 'study-test', STUDY_IDENTITY_DATABASE_ID: 'study-identity-test', STUDY_ID: harness.studyId },
    (line) => lines.push(line),
  );
const confirm = ['--reason', 'test', '--operator', 'tester', '--confirm'];
const control = () => studyControls.get(studyFirestore().db, [harness.studyId]);
const audits = async () => (await studyFirestore().identityDb.collection('studyAudit').where('studyId', '==', harness.studyId).get()).docs;

afterAll(async () => {
  await studyControls.ref(studyFirestore().db, harness.studyId).delete();
  for (const doc of await audits()) await doc.ref.delete();
}, 60_000);

const EPOCH = randomUUID();
const timed = {
  actionTime: { clockSegmentId: EPOCH, elapsedMs: 1, clientTimestamp: NOW.toISOString(), sequenceEpochId: EPOCH, lastAllocatedSequence: 0 },
  pendingEvents: [],
};

describe('study:collection (L-6)', () => {
  it('L-6 opening needs both keys; closing stops new starts only and a running session reaches completion', async () => {
    // The gates of a real run: the content is synthetic, but nothing opens for that reason.
    const bothKeys = harness.makeApp({}, { STUDY_COLLECTION_ENABLED: 'true', STUDY_ALLOW_SYNTHETIC: 'false' });
    const oneKey = harness.makeApp({}, { STUDY_COLLECTION_ENABLED: 'false', STUDY_ALLOW_SYNTHETIC: 'false' });
    const closed = async (api: typeof bothKeys) => {
      const res = await create(api, newUid());
      expect([res.status, ((await res.json()) as { code: string }).code]).toEqual([403, 'COLLECTION_CLOSED']);
    };

    await closed(bothKeys);
    await run('--open');
    expect(await control()).toBeNull();
    await run('--open', ...confirm);
    expect(await control()).toMatchObject({ collectionOpen: true, changedBy: 'tester', reason: 'test' });
    await closed(oneKey);

    const uid = newUid();
    expect([200, 201]).toContain((await create(bothKeys, uid)).status);
    const waiting = newUid();
    expect([200, 201]).toContain((await create(bothKeys, waiting)).status);
    const move = async (path: string, body: Record<string, unknown>) => {
      const { session } = SessionRes.parse(await (await get(bothKeys, '/session', uid)).json());
      const res = await send(bothKeys, 'POST', path, uid, { baseVersion: session.stateVersion, ...body }, { 'Idempotency-Key': randomUUID() });
      expect(res.status, path).toBe(200);
    };
    await move('/session/start', { codeSavedConfirmed: true });

    await run('--close', ...confirm);
    expect((await control())?.collectionOpen).toBe(false);
    await closed(bothKeys);
    // Someone who had not pressed Start cannot start any more (APP-FLOW section 3).
    const late = await send(bothKeys, 'POST', '/session/start', waiting, { baseVersion: 1, codeSavedConfirmed: true }, { 'Idempotency-Key': randomUUID() });
    expect(late.status).toBe(403);

    expect((await get(bothKeys, '/tasks/current', uid)).status).toBe(200);
    await move('/session/exit', timed);
    await move('/debrief/acknowledge', { debriefVersion: fixture.config.versions.debrief });
    const { formB } = fixture.texts;
    await move('/consent/final', {
      consentVersion: formB.version,
      decision: 'ACCEPTED',
      acknowledgements: Object.fromEntries(formB.statements.map((s) => [s.id, true])),
    });
    const completion = CompletionRes.parse(await (await get(bothKeys, '/completion', uid)).json());
    expect(completion.session.stage).toBe('COMPLETE');

    expect((await audits()).map((d) => d.get('command')).sort()).toEqual(['study:collection --close', 'study:collection --open']);
  }, 60_000);

  it('L-6 refuses both or neither direction, and a change without a reason or an operator', async () => {
    const before = await control();
    await expect(run()).rejects.toThrow('exactly one');
    await expect(run('--open', '--close', ...confirm)).rejects.toThrow('exactly one');
    await expect(run('--open', '--confirm', '--operator', 'tester')).rejects.toThrow('--reason is required');
    await expect(run('--open', '--confirm', '--reason', 'x')).rejects.toThrow('--operator is required');
    expect(await control()).toEqual(before);
  });
});
