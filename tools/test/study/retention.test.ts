import { randomUUID } from 'node:crypto';
import { consentRecords, paths, sessionIdentities, sessions } from '@logina/db/study';
import { studyFirestore } from '@logina/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeHmac, normaliseCode } from '../../../apps/api/src/study/codes.js';
import { fixture, HMAC_KEY, NOW, studyHarness } from '../../../apps/api/test/study/helpers.js';
import { retention, type RetentionDeps } from '../../study/retention.js';
import { participant, removeLeftovers, type Participant } from './participant.js';

const harness = studyHarness();
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const people: Participant[] = [];

const run = async (before: Date | null, now: Date, flags: string[] = [], deps: Partial<RetentionDeps> = {}) => {
  const deletedUsers: string[] = [];
  const env = {
    STUDY_PROJECT_ID: 'logina-research',
    STUDY_DATABASE_ID: 'study-test',
    STUDY_IDENTITY_DATABASE_ID: 'study-identity-test',
    STUDY_ID: harness.studyId,
  };
  const result = await retention([...(before ? ['--before', before.toISOString()] : []), '--operator', 'test', ...flags], env, () => {}, {
    deleteAuthUser: async (uid) => void deletedUsers.push(uid),
    now: () => now,
    ...deps,
  });
  const listed = Object.fromEntries(result.listed.map((s) => [s.sessionId, s.reason]));
  return { ...result, listed, deletedUsers };
};
const exists = async ({ sessionId }: Participant) => (await sessions.get(studyFirestore().db, [sessionId])) !== null;

beforeAll(async () => {
  const api = harness.makeApp();
  for (const decision of ['ACCEPTED', 'DECLINED', 'PENDING'] as const) people.push(await participant(harness, api, decision));
}, 180_000);

afterAll(async () => {
  await removeLeftovers(harness.studyId, people, (code) => codeHmac(normaliseCode(code)!, HMAC_KEY));
}, 120_000);

describe('study:retention', () => {
  it('B-11.7 retention dry run lists sessions past the date and EXCLUDED_NO_FORM_B sessions past the window; --confirm deletes them', async () => {
    const [accepted, declined, pending] = people as [Participant, Participant, Participant];
    // Inside the 14-day window, nothing has reached its end.
    expect((await run(days(-1), days(1))).listed).toEqual({});
    const noFormB = { [declined.sessionId]: 'NO_FORM_B', [pending.sessionId]: 'NO_FORM_B' };
    expect((await run(days(-1), days(15))).listed).toEqual(noFormB);
    expect((await run(days(1), days(1))).listed).toEqual({
      [accepted.sessionId]: 'RETENTION_ENDED',
      [declined.sessionId]: 'RETENTION_ENDED',
      [pending.sessionId]: 'RETENTION_ENDED',
    });
    expect(await Promise.all(people.map(exists))).toEqual([true, true, true]);
    // A date ahead of today may be looked at, never deleted by.
    await expect(run(days(1), days(0), ['--confirm'])).rejects.toThrow('in the future');

    const done = await run(days(-1), days(15), ['--confirm']);
    expect(done.deleted).toBe(2);
    expect(done.deletedUsers.sort()).toEqual([declined.uid, pending.uid].sort());
    expect(await Promise.all(people.map(exists))).toEqual([true, false, false]);
    expect(await sessionIdentities.get(studyFirestore().identityDb, [declined.uid, harness.studyId])).toBeNull();
    expect((await run(days(-1), days(15))).listed).toEqual({});
  }, 120_000);

  it('B-11.7 a session never started and an identity without a session are listed past the window', async () => {
    const api = harness.makeApp();
    const { db, identityDb } = studyFirestore();
    const leftover = async () => {
      const { uid, session, participantCode } = await harness.newSession(api);
      const person = { uid, sessionId: session.sessionId, code: participantCode, attemptId: '', assignmentId: '' };
      people.push(person);
      return person;
    };
    const neverStarted = await leftover();
    const halfCreated = await leftover();
    await db.recursiveDelete(sessions.ref(db, halfCreated.sessionId));

    expect((await run(days(-1), days(1))).listed).toEqual({});
    const found = await run(days(-1), days(15), ['--confirm']);
    expect(found.listed).toEqual({ [neverStarted.sessionId]: 'NEVER_STARTED', [halfCreated.sessionId]: 'NO_SESSION' });
    expect(found.deletedUsers.sort()).toEqual([neverStarted.uid, halfCreated.uid].sort());
    expect(await exists(neverStarted)).toBe(false);
    for (const { uid } of [neverStarted, halfCreated]) expect(await sessionIdentities.get(identityDb, [uid, harness.studyId])).toBeNull();
  }, 90_000);

  it('B-11.7 a session started or appearing after the listing is not deleted', async () => {
    const api = harness.makeApp();
    const { db } = studyFirestore();
    const leftover = async () => {
      const { uid, session, participantCode } = await harness.newSession(api);
      const person = { uid, sessionId: session.sessionId, code: participantCode, attemptId: '', assignmentId: '' };
      people.push(person);
      return person;
    };
    const start = (uid: string) =>
      harness.send(api, 'POST', '/session/start', uid, { baseVersion: 1, codeSavedConfirmed: true }, { 'Idempotency-Key': randomUUID() });

    const startsLate = await leftover();
    const appearsLate = await leftover();
    const ref = sessions.ref(db, appearsLate.sessionId);
    const stored = (await ref.get()).data()!;
    await db.recursiveDelete(ref);
    const skipped = await run(days(-1), days(15), ['--confirm'], {
      beforeDelete: async () => {
        expect((await start(startsLate.uid)).status).toBe(200);
        await ref.set(stored);
      },
    });
    expect(skipped.listed).toEqual({ [startsLate.sessionId]: 'NEVER_STARTED', [appearsLate.sessionId]: 'NO_SESSION' });
    expect([skipped.deleted, skipped.failed, skipped.deletedUsers]).toEqual([0, 0, []]);
    expect(await Promise.all([startsLate, appearsLate].map(exists))).toEqual([true, true]);

    // A delete that fails half way: the session is already closed to its participant, and a rerun finds it.
    const failed = await run(days(-1), days(15), ['--confirm'], {
      deleteAuthUser: async () => {
        throw new Error('unavailable');
      },
    });
    expect([failed.listed, failed.failed]).toEqual([{ [appearsLate.sessionId]: 'NEVER_STARTED' }, 1]);
    const closed = await sessions.get(db, [appearsLate.sessionId]);
    expect(closed).toMatchObject({ status: 'CREATED', dataUseGate: 'BLOCKED', withdrawnAt: null, stateVersion: 2 });
    const refused = await start(appearsLate.uid);
    expect([refused.status, ((await refused.json()) as { code: string }).code]).toEqual([403, 'SESSION_BLOCKED']);

    const again = await run(days(-1), days(15), ['--confirm']);
    expect([again.listed, again.deleted]).toEqual([{ [appearsLate.sessionId]: 'NEVER_STARTED' }, 1]);
    expect(await exists(appearsLate)).toBe(false);
  }, 120_000);

  it('B-11.7 a Form B accepted after the listing keeps the session, and one accepted only on record is never listed', async () => {
    const api = harness.makeApp();
    const { db } = studyFirestore();
    const person = await participant(harness, api, 'PENDING');
    people.push(person);
    const post = async (path: string, body: Record<string, unknown>) => {
      const baseVersion = (await sessions.get(db, [person.sessionId]))!.stateVersion;
      return harness.send(api, 'POST', path, person.uid, { baseVersion, ...body }, { 'Idempotency-Key': randomUUID() });
    };
    const { formB } = fixture.texts;
    const acknowledgements = Object.fromEntries(formB.statements.map((s) => [s.id, true]));
    const result = await run(null, days(15), ['--confirm'], {
      beforeDelete: async () => {
        expect((await post('/debrief/acknowledge', { debriefVersion: fixture.config.versions.debrief })).status).toBe(200);
        expect((await post('/consent/final', { consentVersion: formB.version, decision: 'ACCEPTED', acknowledgements })).status).toBe(200);
      },
    });
    expect([result.listed, result.deleted]).toEqual([{ [person.sessionId]: 'NO_FORM_B' }, 0]);
    expect(await sessions.get(db, [person.sessionId])).toMatchObject({ dataUseGate: 'OPEN', formB: { decision: 'ACCEPTED' } });

    // As if the second write of the decision had failed.
    await sessions.ref(db, person.sessionId).update({ formB: { decision: 'PENDING', version: null, decidedAt: null } });
    expect((await run(null, days(15))).listed).toEqual({});
  }, 120_000);

  it('B-11.7 a Form B recorded just before the close gives the session back', async () => {
    const api = harness.makeApp();
    const { db, identityDb } = studyFirestore();
    const person = await participant(harness, api, 'PENDING');
    people.push(person);
    const formA = (await consentRecords.get(identityDb, [person.sessionId, 'A']))!;
    const result = await run(null, days(15), ['--confirm'], {
      // The first of the decision's two writes; the second would find the session closed.
      beforeDelete: async () => void (await consentRecords.ref(identityDb, person.sessionId, 'B').set({ ...formA, form: 'B', decision: 'ACCEPTED' })),
    });
    expect([result.listed, result.deleted, result.failed]).toEqual([{ [person.sessionId]: 'NO_FORM_B' }, 0, 0]);
    expect((await sessions.get(db, [person.sessionId]))!.dataUseGate).toBe('OPEN');
  }, 120_000);

  it('B-11.7 a session closed by an interrupted --before run stays due without --before', async () => {
    const { db } = studyFirestore();
    const [accepted] = people as [Participant];
    await sessions.ref(db, accepted.sessionId).update({ dataUseGate: 'BLOCKED' });
    try {
      expect((await run(null, days(1))).listed).toEqual({ [accepted.sessionId]: 'RETENTION_ENDED' });
    } finally {
      await sessions.ref(db, accepted.sessionId).update({ dataUseGate: 'OPEN' });
    }
  }, 60_000);

  it('B-11.7 a participant cannot write to a session that is being deleted', async () => {
    const api = harness.makeApp();
    const { db, identityDb } = studyFirestore();
    const person = await participant(harness, api, 'PENDING');
    people.push(person);
    const { stateVersion } = (await sessions.get(db, [person.sessionId]))!;
    const statuses: number[] = [];
    const result = await run(null, days(15), ['--confirm'], {
      deleteAuthUser: async () => {
        const body = { baseVersion: stateVersion, debriefVersion: fixture.config.versions.debrief };
        statuses.push((await harness.send(api, 'POST', '/debrief/acknowledge', person.uid, body, { 'Idempotency-Key': randomUUID() })).status);
      },
    });
    expect([result.deleted, statuses]).toEqual([1, [403]]);
    expect(await db.doc(paths.session(person.sessionId)).listCollections()).toEqual([]);
    // Consent records are kept as the proof of what was agreed.
    expect(await consentRecords.get(identityDb, [person.sessionId, 'A'])).not.toBeNull();
  }, 120_000);

  it('B-11.7 --before never deletes real sessions inside the minimum retention', async () => {
    const { db } = studyFirestore();
    const [accepted] = people as [Participant];
    await sessions.ref(db, accepted.sessionId).update({ isSynthetic: false });
    try {
      expect((await run(days(1), days(2))).listed).toMatchObject({ [accepted.sessionId]: 'RETENTION_ENDED' });
      await expect(run(days(1), days(2), ['--confirm'])).rejects.toThrow('less than 5 years ago');
      expect((await run(null, days(2), ['--confirm'])).listed).toEqual({});
      expect(await exists(accepted)).toBe(true);
    } finally {
      await sessions.ref(db, accepted.sessionId).update({ isSynthetic: true });
    }
  }, 120_000);
});
