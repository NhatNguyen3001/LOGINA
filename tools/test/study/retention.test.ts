import { sessionIdentities, sessions } from '@logina/db/study';
import { studyFirestore } from '@logina/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeHmac, normaliseCode } from '../../../apps/api/src/study/codes.js';
import { HMAC_KEY, NOW, studyHarness } from '../../../apps/api/test/study/helpers.js';
import { retention } from '../../study/retention.js';
import { participant, removeLeftovers, type Participant } from './participant.js';

const harness = studyHarness();
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const people: Participant[] = [];

const run = async (before: Date, now: Date, flags: string[] = []) => {
  const deletedUsers: string[] = [];
  const env = {
    STUDY_PROJECT_ID: 'logina-research',
    STUDY_DATABASE_ID: 'study-test',
    STUDY_IDENTITY_DATABASE_ID: 'study-identity-test',
    STUDY_ID: harness.studyId,
  };
  const result = await retention(['--before', before.toISOString(), '--operator', 'test', ...flags], env, () => {}, {
    deleteAuthUser: async (uid) => void deletedUsers.push(uid),
    now: () => now,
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
});
