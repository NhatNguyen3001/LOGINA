import { randomUUID } from 'node:crypto';
import { ChallengeRes, SessionRes, SessionWithAckRes, TaskRes, type ParticipantQuestion } from '@logina/contracts/study';
import { attempts, commits, deliveries, assignments, drafts, evaluations, paths, sessions } from '@logina/db/study';
import { studyFirestore } from '@logina/test-utils';
import { beforeAll, describe, expect, it } from 'vitest';
import { fixture, NOW, studyHarness } from './helpers.js';

const harness = studyHarness();
const { makeApp, newSession, send, get, seedStudy } = harness;
type App = ReturnType<typeof makeApp>;

let clock = NOW;
const app = (env: Record<string, string> = {}) => makeApp({ now: () => clock }, env);
beforeAll(() => {
  clock = NOW;
});

const EPOCH = randomUUID();
const actionTime = (lastAllocatedSequence = 0) => ({
  clockSegmentId: EPOCH,
  elapsedMs: 5000,
  clientTimestamp: NOW.toISOString(),
  sequenceEpochId: EPOCH,
  lastAllocatedSequence,
});

/** A complete valid answer to what is on screen. */
function answerFor({ interaction }: ParticipantQuestion) {
  if (interaction.type === 'Q1') return { type: 'Q1', optionId: interaction.options[0]!.id };
  if (interaction.type === 'Q4') {
    return { type: 'Q4', placements: Object.fromEntries(interaction.slots.map((slot, i) => [slot.id, interaction.cards[i]!.id])) };
  }
  const blanks = interaction.segments.flatMap((s) => (s.type === 'BLANK' ? [s.id] : []));
  return { type: 'Q5', responses: Object.fromEntries(blanks.map((id) => [id, 'x'])) };
}

const post = (api: App, uid: string, path: string, body: unknown, key: string = randomUUID()) =>
  send(api, 'POST', path, uid, body, { 'Idempotency-Key': key });
const codeOf = async (res: Response) => [res.status, ((await res.json()) as { code: string }).code];
const viewOf = async (api: App, uid: string) => SessionRes.parse(await (await get(api, '/session', uid)).json()).session;
const questionOf = async (api: App, uid: string) => TaskRes.parse(await (await get(api, '/tasks/current', uid)).json());

const started = async (api: App) => {
  const { uid, session } = await newSession(api);
  await post(api, uid, '/session/start', { baseVersion: 1, codeSavedConfirmed: true });
  return { uid, sessionId: session.sessionId };
};

/** The body a lock or submit of the current question would send. */
async function commitBody(api: App, uid: string, changes: Record<string, unknown> = {}) {
  const { session, question } = await questionOf(api, uid);
  return {
    baseVersion: session.stateVersion,
    attemptId: question.attemptId,
    answer: answerFor(question),
    confidence: 3,
    actionTime: actionTime(),
    pendingEvents: [] as unknown[],
    ...changes,
  };
}

const lock = async (api: App, uid: string, changes: Record<string, unknown> = {}) =>
  post(api, uid, '/tasks/current/lock', await commitBody(api, uid, changes));
const skip = async (api: App, uid: string) => {
  const { session, question } = await questionOf(api, uid);
  return post(api, uid, '/tasks/current/skip', { baseVersion: session.stateVersion, attemptId: question.attemptId, actionTime: actionTime(), pendingEvents: [] });
};
const challenge = (api: App, uid: string, attemptId: string) => post(api, uid, '/tasks/current/challenge', { attemptId });
const done = async (res: Response | Promise<Response>) => {
  const response = await res;
  expect(response.status).toBe(200);
  return SessionWithAckRes.parse(await response.json());
};

const attemptDocs = async (sessionId: string) =>
  (await studyFirestore().db.collection(`${paths.session(sessionId)}/attempts`).get()).docs
    .map((d) => d.data())
    .sort((a, b) => a.index - b.index);
const eventsOf = async (sessionId: string, name: 'serverEvents' | 'clientEvents') =>
  (await studyFirestore().db.collection(`${paths.session(sessionId)}/${name}`).get()).docs
    .map((d) => d.data())
    .sort((a, b) => (a.serverSequence ?? a.sequenceNumber) - (b.serverSequence ?? b.sequenceNumber));
const sessionDoc = async (sessionId: string) => (await sessions.get(studyFirestore().db, [sessionId]))!;

/** Skips forward to the first attempt that matches: allocation is random, the path to it is not. */
async function walkTo(api: App, uid: string, sessionId: string, matches: (a: { type: string; conditionReservation: string }) => boolean) {
  for (;;) {
    const current = (await viewOf(api, uid)).currentAttemptId!;
    const attempt = (await attemptDocs(sessionId)).find((a) => a.attemptId === current)!;
    if (matches(attempt as never)) return attempt;
    expect((await skip(api, uid)).status).toBe(200);
  }
}
const challenged = (a: { conditionReservation: string }) => a.conditionReservation !== 'NONE';
const unchallenged = (a: { conditionReservation: string }) => a.conditionReservation === 'NONE';

describe('lock', () => {
  it('B-06.4 lock creates commits/INITIAL, assignment and seeded FINAL draft with confidence null', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    const attempt = await walkTo(api, uid, sessionId, challenged);
    const body = await commitBody(api, uid);
    const before = await sessionDoc(sessionId);
    const { session, eventAck } = await done(post(api, uid, '/tasks/current/lock', body));

    expect(session).toMatchObject({ currentAttemptId: attempt.attemptId, currentPhase: 'CHALLENGE_PENDING', stateVersion: body.baseVersion + 1 });
    expect(eventAck).toEqual({ acceptedIds: [], duplicateIds: [], rejected: [] });
    const { db } = studyFirestore();
    const ids: [string, string] = [sessionId, attempt.attemptId];
    const commit = (await commits.get(db, [...ids, 'INITIAL']))!;
    expect(commit).toMatchObject({ kind: 'INITIAL', answer: body.answer, confidence: 3, stateVersionAfter: session.stateVersion, actionTime: body.actionTime });
    expect(commit.answerHash).toMatch(/^[0-9a-f]{64}$/);
    const assignment = (await assignments.get(db, ids))!;
    expect(assignment.condition).toBe(attempt.conditionReservation);
    const variant = fixture.challenges.find((c) => c.challengeId === assignment.challengeId)!;
    expect([variant.questionId, variant.condition]).toEqual([attempt.questionId, attempt.conditionReservation]);
    expect(await drafts.get(db, [...ids, 'FINAL'])).toMatchObject({ answer: body.answer, confidence: null, draftSeq: 0 });
    expect(await deliveries.get(db, ids)).toBeNull();
    expect(await attempts.get(db, ids)).toMatchObject({ phase: 'CHALLENGE_PENDING', assignmentId: assignment.assignmentId, outcome: null });
    expect((await attempts.get(db, ids))!.initialScore).not.toBeNull();

    const added = (await eventsOf(sessionId, 'serverEvents')).filter((e) => e.serverSequence > before.serverSequence);
    expect(added.map((e) => e.eventType)).toEqual(['INITIAL_ANSWER_LOCKED', 'CHALLENGE_ASSIGNED']);
    expect(added[0]).toMatchObject({ commitId: commit.commitId, assignmentId: null, attemptPhase: 'CHALLENGE_PENDING' });
    expect(added[1]).toMatchObject({ assignmentId: assignment.assignmentId });
    // Neither the response nor the question tells the condition or a score.
    const text = JSON.stringify([session, eventAck, await questionOf(api, uid)]);
    for (const hidden of ['condition', 'correct', variant.challengeId, variant.text]) expect(text).not.toContain(hidden);
  });

  it('B-06.5 lock with no matching variant closes the attempt with CHALLENGE_UNAVAILABLE and advances', async () => {
    const study = await seedStudy((b) => ({ ...b, challenges: [] }));
    const api = app({ STUDY_ID: study });
    const { uid, sessionId } = await started(api);
    const attempt = await walkTo(api, uid, sessionId, challenged);
    const { session } = await done(lock(api, uid));
    const all = await attemptDocs(sessionId);
    expect(all.find((a) => a.attemptId === attempt.attemptId)).toMatchObject({
      phase: 'CLOSED',
      outcome: 'COMPLETED',
      flags: ['CHALLENGE_UNAVAILABLE'],
      assignmentId: null,
    });
    expect(session.completedCount).toBe(1);
    if (attempt.index < 6) expect(session.currentAttemptId).toBe(all[attempt.index]!.attemptId);
    expect(await assignments.get(studyFirestore().db, [sessionId, attempt.attemptId])).toBeNull();
  }, 60_000);

  it('B-06.6 lock of an unchallenged attempt closes it and opens the next', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    const attempt = await walkTo(api, uid, sessionId, unchallenged);
    const { session } = await done(lock(api, uid));
    const all = await attemptDocs(sessionId);
    expect(all.find((a) => a.attemptId === attempt.attemptId)).toMatchObject({ phase: 'CLOSED', outcome: 'COMPLETED', flags: [] });
    expect(session.completedCount).toBe(1);
    if (attempt.index < 6) {
      const next = all[attempt.index]!;
      expect([session.currentAttemptId, session.currentPhase]).toEqual([next.attemptId, 'INITIAL_ANSWERING']);
      expect([next.phase, next.openedAt !== null]).toEqual(['INITIAL_ANSWERING', true]);
    } else {
      expect(session.status).toBe('ENDED');
    }
  });

  it('B-06.7 two locks with the same key give one commit; the second is a replay', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    const attempt = await walkTo(api, uid, sessionId, challenged);
    const body = await commitBody(api, uid);
    const key = randomUUID();
    const both = await Promise.all([post(api, uid, '/tasks/current/lock', body, key), post(api, uid, '/tasks/current/lock', body, key)]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(both.map((r) => r.headers.get('Idempotent-Replay')).sort()).toEqual([null, 'true'].sort());
    const locked = (await eventsOf(sessionId, 'serverEvents')).filter((e) => e.eventType === 'INITIAL_ANSWER_LOCKED');
    expect(locked).toHaveLength(1);
    expect((await sessionDoc(sessionId)).stateVersion).toBe(body.baseVersion + 1);

    const other = await post(api, uid, '/tasks/current/lock', { ...body, confidence: 1 }, key);
    expect(await codeOf(other)).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
    const stale = await post(api, uid, '/tasks/current/lock', body);
    expect(await codeOf(stale)).toEqual([409, 'INVALID_PHASE']);
    expect((await commits.get(studyFirestore().db, [sessionId, attempt.attemptId, 'INITIAL']))!.confidence).toBe(3);
  });

  it('B-06.7 a stale baseVersion is VERSION_CONFLICT and a lock after expiry is 410', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    const body = await commitBody(api, uid);
    const stale = await post(api, uid, '/tasks/current/lock', { ...body, baseVersion: 1 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'VERSION_CONFLICT', currentStateVersion: 2 });
    clock = new Date(NOW.getTime() + 20_000_000);
    harness.limitTimes.add(clock.getTime());
    expect(await codeOf(await post(api, uid, '/tasks/current/lock', body))).toEqual([410, 'SESSION_ENDED']);
    expect(await sessionDoc(sessionId)).toMatchObject({ status: 'ENDED', endReason: 'EXPIRED' });
    expect((await eventsOf(sessionId, 'serverEvents')).map((e) => e.eventType)).not.toContain('INITIAL_ANSWER_LOCKED');
    clock = NOW;
  });

  it('B-06.8 invalid answers answer 400 INVALID_ANSWER', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    const refused = async (changes: Record<string, unknown>) => {
      const before = await sessionDoc(sessionId);
      expect(await codeOf(await lock(api, uid, changes))).toEqual([400, 'INVALID_ANSWER']);
      expect(await sessionDoc(sessionId)).toEqual(before);
    };
    await walkTo(api, uid, sessionId, (a) => a.type === 'Q1');
    await refused({ answer: { type: 'Q1', optionId: 'nope' } });
    await refused({ confidence: 5 });
    await refused({ confidence: 0 });
    expect((await eventsOf(sessionId, 'serverEvents')).map((e) => e.eventType)).not.toContain('INITIAL_ANSWER_LOCKED');

    for (const type of ['Q4', 'Q5']) {
      const other = await started(api);
      await walkTo(api, other.uid, other.sessionId, (a) => a.type === type);
      const { question } = await questionOf(api, other.uid);
      const answer = answerFor(question) as { placements?: Record<string, string>; responses?: Record<string, string> };
      const broken =
        type === 'Q4'
          ? { type: 'Q4', placements: Object.fromEntries(Object.keys(answer.placements!).map((slot, i) => [slot, i === 1 ? 'nope' : Object.values(answer.placements!)[i]!])) }
          : { type: 'Q5', responses: { ...answer.responses, [Object.keys(answer.responses!)[0]!]: '   ' } };
      expect(await codeOf(await lock(api, other.uid, { answer: broken }))).toEqual([400, 'INVALID_ANSWER']);
    }
    // A repeated card does not even fit the contract, and is still an answer problem.
    const { question } = await questionOf(api, uid);
    const same = { type: 'Q4', placements: { s1: 'c1', s2: 'c1', s3: 'c3', s4: 'c4' } };
    const res = await post(api, uid, '/tasks/current/lock', { baseVersion: 2, attemptId: question.attemptId, answer: same, confidence: 2, actionTime: actionTime(), pendingEvents: [] });
    expect(await codeOf(res)).toEqual([400, 'INVALID_ANSWER']);
  }, 90_000);
});

describe('challenge', () => {
  it('B-06.9 challenge writes delivery and CHALLENGE_DELIVERED once; a second call returns the same text and writes nothing', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    const attempt = await walkTo(api, uid, sessionId, challenged);
    await done(lock(api, uid));
    const pending = await sessionDoc(sessionId);

    const first = await challenge(api, uid, attempt.attemptId);
    expect(first.status).toBe(200);
    const body = ChallengeRes.parse(await first.json());
    const { db } = studyFirestore();
    const assignment = (await assignments.get(db, [sessionId, attempt.attemptId]))!;
    const text = fixture.challenges.find((c) => c.challengeId === assignment.challengeId)!.text;
    expect(body.challenge).toEqual({ assignmentId: assignment.assignmentId, text });
    expect(body.session).toMatchObject({ currentPhase: 'RECONSIDERATION', stateVersion: pending.stateVersion + 1 });
    const delivery = (await deliveries.get(db, [sessionId, attempt.attemptId]))!;
    const delivered = (await eventsOf(sessionId, 'serverEvents')).filter((e) => e.eventType === 'CHALLENGE_DELIVERED');
    expect(delivered.map((e) => [e.eventId, e.assignmentId])).toEqual([[delivery.serverEventId, assignment.assignmentId]]);
    expect(await attempts.get(db, [sessionId, attempt.attemptId])).toMatchObject({ phase: 'RECONSIDERATION', deliveredAt: NOW.toISOString() });

    const after = await sessionDoc(sessionId);
    const again = ChallengeRes.parse(await (await challenge(api, uid, attempt.attemptId)).json());
    expect(again.challenge).toEqual(body.challenge);
    expect(await sessionDoc(sessionId)).toEqual(after);
    expect((await questionOf(api, uid)).question.challenge).toEqual(body.challenge);
  });

  it('B-06.10 challenge before lock answers 409 INVALID_PHASE', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    const attempt = await walkTo(api, uid, sessionId, challenged);
    expect(await codeOf(await challenge(api, uid, attempt.attemptId))).toEqual([409, 'INVALID_PHASE']);
    expect(await deliveries.get(studyFirestore().db, [sessionId, attempt.attemptId])).toBeNull();
  });
});

describe('submit', () => {
  it('B-06.11 submit creates commits/FINAL and a PENDING evaluation and moves to stage EVALUATION', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    const attempt = await walkTo(api, uid, sessionId, challenged);
    await done(lock(api, uid));
    const early = await commitBody(api, uid);
    expect(await codeOf(await post(api, uid, '/tasks/current/submit', early))).toEqual([409, 'INVALID_PHASE']);
    await challenge(api, uid, attempt.attemptId);

    const body = await commitBody(api, uid, { confidence: 2 });
    const key = randomUUID();
    const { session } = await done(post(api, uid, '/tasks/current/submit', body, key));
    expect(session).toMatchObject({
      stage: 'EVALUATION',
      status: 'ACTIVE',
      currentEvaluationAttemptId: attempt.attemptId,
      currentAttemptId: null,
      currentPhase: null,
    });
    const { db } = studyFirestore();
    expect(await commits.get(db, [sessionId, attempt.attemptId, 'FINAL'])).toMatchObject({ kind: 'FINAL', confidence: 2, answer: body.answer });
    expect(await evaluations.get(db, [sessionId, attempt.attemptId])).toMatchObject({ status: 'PENDING', draftSeq: 0, draft: { intent: null, explanation: null } });
    const stored = (await attempts.get(db, [sessionId, attempt.attemptId]))!;
    expect(stored).toMatchObject({ phase: 'CLOSED', outcome: 'COMPLETED', submittedAt: NOW.toISOString() });
    expect(stored.finalScore).not.toBeNull();

    const replay = await post(api, uid, '/tasks/current/submit', body, key);
    expect([replay.status, replay.headers.get('Idempotent-Replay')]).toEqual([200, 'true']);
  });
});

describe('skip', () => {
  it('B-06.12 skip works in INITIAL_ANSWERING, CHALLENGE_PENDING and RECONSIDERATION and keeps existing commits', async () => {
    const api = app();
    for (const phase of ['INITIAL_ANSWERING', 'CHALLENGE_PENDING', 'RECONSIDERATION']) {
      const { uid, sessionId } = await started(api);
      const attempt = await walkTo(api, uid, sessionId, challenged);
      if (phase !== 'INITIAL_ANSWERING') await done(lock(api, uid));
      if (phase === 'RECONSIDERATION') await challenge(api, uid, attempt.attemptId);
      const before = await viewOf(api, uid);
      const { session } = await done(skip(api, uid));
      expect(session.skippedCount).toBe(before.skippedCount + 1);
      const { db } = studyFirestore();
      expect(await attempts.get(db, [sessionId, attempt.attemptId])).toMatchObject({ phase: 'CLOSED', outcome: 'SKIPPED', skippedInPhase: phase });
      expect((await commits.get(db, [sessionId, attempt.attemptId, 'INITIAL'])) !== null).toBe(phase !== 'INITIAL_ANSWERING');
      expect((await deliveries.get(db, [sessionId, attempt.attemptId])) !== null).toBe(phase === 'RECONSIDERATION');
      expect(await evaluations.get(db, [sessionId, attempt.attemptId])).toBeNull();
      expect((await eventsOf(sessionId, 'serverEvents')).map((e) => e.eventType)).toContain('TASK_SKIPPED');
    }
  }, 90_000);

  it('B-06.12 skip is refused when the study disables it', async () => {
    const study = await seedStudy((b) => ({ ...b, config: { ...b.config, skipEnabled: false } }));
    const api = app({ STUDY_ID: study });
    const { uid } = await started(api);
    expect(await codeOf(await skip(api, uid))).toEqual([409, 'INVALID_PHASE']);
  }, 60_000);
});

describe('events in commits', () => {
  const event = (attemptId: string, sequenceNumber: number) => ({
    eventId: randomUUID(),
    schemaVersion: '0.2',
    attemptId,
    phase: 'INITIAL',
    sequenceEpochId: EPOCH,
    sequenceNumber,
    clockSegmentId: EPOCH,
    clientTimestamp: NOW.toISOString(),
    elapsedMs: sequenceNumber,
    eventType: 'CONFIDENCE_SELECTED',
    payload: { previousValue: null, value: 3 },
  });

  it('B-06.13 events in a lock body are stored; a malformed one does not fail the lock', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    const { question } = await questionOf(api, uid);
    const good = event(question.attemptId, 1);
    const bad = { ...event(question.attemptId, 2), payload: { value: 'three' } };
    const body = await commitBody(api, uid, { pendingEvents: [good, bad], actionTime: actionTime(9) });
    const key = randomUUID();
    const { eventAck } = await done(post(api, uid, '/tasks/current/lock', body, key));
    expect(eventAck).toEqual({ acceptedIds: [good.eventId], duplicateIds: [], rejected: [{ eventId: bad.eventId, code: 'EVENT_INVALID', retryable: false }] });
    expect(await eventsOf(sessionId, 'clientEvents')).toMatchObject([{ eventId: good.eventId, via: 'COMMIT', late: false }]);
    expect((await sessionDoc(sessionId)).events).toEqual({ total: 1, rejectedCap: 0, lastAllocatedSequence: { [EPOCH]: 9 } });
    expect((await attemptDocs(sessionId))[0]!.eventCount).toBe(1);

    // A replay acknowledges only what is stored, so the outbox keeps nothing it still has to send.
    const replay = await done(post(api, uid, '/tasks/current/lock', body, key));
    expect(replay.eventAck).toEqual({ acceptedIds: [], duplicateIds: [good.eventId], rejected: [] });
  });
});

describe('the last task', () => {
  it('B-06.14 locking the last unchallenged attempt ends the session COMPLETED', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    for (let i = 1; i < 6; i++) await done(skip(api, uid));
    const last = (await attemptDocs(sessionId))[5]!;
    // Which condition falls on the last attempt is random; this case is about an unchallenged one.
    await attempts.ref(studyFirestore().db, sessionId, last.attemptId).update({ conditionReservation: 'NONE' });
    const { session } = await done(lock(api, uid));
    expect(session).toMatchObject({
      status: 'ENDED',
      stage: 'DEBRIEF',
      endReason: 'COMPLETED',
      currentAttemptId: null,
      currentPhase: null,
      completedCount: 1,
      skippedCount: 5,
    });
    expect((await sessionDoc(sessionId)).endedAt).toBe(NOW.toISOString());
    const events = await eventsOf(sessionId, 'serverEvents');
    expect(events.at(-1)).toMatchObject({ eventType: 'SESSION_ENDED', endReason: 'COMPLETED' });
    expect((await attemptDocs(sessionId)).map((a) => a.outcome)).toEqual([...Array(5).fill('SKIPPED'), 'COMPLETED']);
  }, 60_000);
});
