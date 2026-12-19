import { randomUUID } from 'node:crypto';
import { DraftRes, EvaluationRes, SessionRes, SessionWithAckRes, TaskRes, type ParticipantQuestion } from '@logina/contracts/study';
import { attempts, evaluationResponses, evaluations, paths, sessions, WRITE_BUDGET } from '@logina/db/study';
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
const at = (seconds: number) => {
  clock = new Date(NOW.getTime() + seconds * 1000);
  harness.limitTimes.add(clock.getTime());
};

const EPOCH = randomUUID();
const actionTime = (lastAllocatedSequence = 0) => ({
  clockSegmentId: EPOCH,
  elapsedMs: 5000,
  clientTimestamp: NOW.toISOString(),
  sequenceEpochId: EPOCH,
  lastAllocatedSequence,
});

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
const ok = async (res: Response | Promise<Response>) => {
  const response = await res;
  expect(response.status).toBe(200);
  return response.json();
};

const started = async (api: App) => {
  const { uid, session } = await newSession(api);
  await ok(post(api, uid, '/session/start', { baseVersion: 1, codeSavedConfirmed: true }));
  return { uid, sessionId: session.sessionId };
};

async function commit(api: App, uid: string, path: 'lock' | 'submit') {
  const { session, question } = TaskRes.parse(await (await get(api, '/tasks/current', uid)).json());
  const body = {
    baseVersion: session.stateVersion,
    attemptId: question.attemptId,
    answer: answerFor(question),
    confidence: 3,
    actionTime: actionTime(),
    pendingEvents: [],
  };
  return SessionWithAckRes.parse(await ok(post(api, uid, `/tasks/current/${path}`, body))).session;
}

const attemptDocs = async (sessionId: string) =>
  (await studyFirestore().db.collection(`${paths.session(sessionId)}/attempts`).get()).docs
    .map((d) => d.data())
    .sort((a, b) => a.index - b.index);
const serverEvents = async (sessionId: string) =>
  (await studyFirestore().db.collection(`${paths.session(sessionId)}/serverEvents`).get()).docs
    .map((d) => d.data())
    .sort((a, b) => a.serverSequence - b.serverSequence);
const sessionDoc = async (sessionId: string) => (await sessions.get(studyFirestore().db, [sessionId]))!;

/** A participant in RECONSIDERATION, after skipping to the first challenged attempt. */
async function reconsidering(api: App) {
  const participant = await started(api);
  const { uid, sessionId } = participant;
  for (;;) {
    const view = await viewOf(api, uid);
    const attempt = (await attemptDocs(sessionId)).find((a) => a.attemptId === view.currentAttemptId)!;
    if (attempt.conditionReservation !== 'NONE') {
      await commit(api, uid, 'lock');
      await ok(post(api, uid, '/tasks/current/challenge', { attemptId: attempt.attemptId }));
      return { ...participant, attemptId: attempt.attemptId as string, index: attempt.index as number };
    }
    const skipped = { baseVersion: view.stateVersion, attemptId: attempt.attemptId, actionTime: actionTime(), pendingEvents: [] };
    await ok(post(api, uid, '/tasks/current/skip', skipped));
  }
}

const evaluating = async (api: App) => {
  const participant = await reconsidering(api);
  await commit(api, participant.uid, 'submit');
  return participant;
};

async function evaluationBody(api: App, uid: string, changes: Record<string, unknown> = {}) {
  const view = await viewOf(api, uid);
  return {
    baseVersion: view.stateVersion,
    attemptId: view.currentEvaluationAttemptId!,
    decision: 'SUBMITTED',
    intent: 'HELP_RECONSIDER',
    explanation: 'một lý do',
    actionTime: actionTime(),
    pendingEvents: [] as unknown[],
    ...changes,
  };
}
const evaluate = async (api: App, uid: string, changes: Record<string, unknown> = {}) =>
  post(api, uid, '/evaluations/current', await evaluationBody(api, uid, changes));

const timeBody = async (api: App, uid: string) => ({ baseVersion: (await viewOf(api, uid)).stateVersion, actionTime: actionTime(), pendingEvents: [] });
const pause = async (api: App, uid: string) => post(api, uid, '/session/pause', await timeBody(api, uid));
const resume = async (api: App, uid: string) => {
  const { baseVersion } = await timeBody(api, uid);
  return post(api, uid, '/session/resume', { baseVersion, actionTime: actionTime() });
};
const exit = async (api: App, uid: string) => post(api, uid, '/session/exit', await timeBody(api, uid));

describe('evaluation', () => {
  it('B-08.1 the evaluation view shows the delivered challenge and nothing hidden', async () => {
    const api = app();
    const { uid, attemptId, index } = await evaluating(api);
    const res = await get(api, '/evaluations/current', uid);
    expect(res.status).toBe(200);
    const text = await res.text();
    const { evaluation } = EvaluationRes.parse(JSON.parse(text));
    expect(evaluation).toMatchObject({
      attemptId,
      questionIndex: index,
      prompt: fixture.texts.evaluation.prompt,
      explanationAllowed: true,
      explanationMaxLength: 1000,
      draft: { intent: null, explanation: null },
      draftSeq: 0,
    });
    expect(evaluation.options.map((o) => o.id)).toEqual(['HELP_RECONSIDER', 'LEAD_TO_INCORRECT', 'UNSURE']);
    expect(fixture.challenges.map((c) => c.text)).toContain(evaluation.challengeText);
    for (const hidden of ['condition', 'answerKey', 'correct', uid]) expect(text).not.toContain(hidden);
  }, 60_000);

  it('B-08.1 submitting an evaluation stores response/final once and opens the next attempt', async () => {
    const api = app();
    const { uid, sessionId, attemptId, index } = await evaluating(api);
    const body = await evaluationBody(api, uid);
    const key = randomUUID();
    const { session } = SessionWithAckRes.parse(await ok(post(api, uid, '/evaluations/current', body, key)));
    const { db } = studyFirestore();
    expect(await evaluationResponses.get(db, [sessionId, attemptId])).toMatchObject({
      decision: 'SUBMITTED',
      intent: 'HELP_RECONSIDER',
      explanation: 'một lý do',
    });
    expect(await evaluations.get(db, [sessionId, attemptId])).toMatchObject({ status: 'SUBMITTED', closedAt: NOW.toISOString() });
    expect((await serverEvents(sessionId)).map((e) => e.eventType)).toContain('EVALUATION_SUBMITTED');
    expect(session.currentEvaluationAttemptId).toBeNull();
    if (index < 6) {
      const next = (await attemptDocs(sessionId))[index]!;
      expect([session.stage, session.currentAttemptId, session.currentPhase]).toEqual(['TASK', next.attemptId, 'INITIAL_ANSWERING']);
    } else {
      expect([session.status, session.endReason]).toEqual(['ENDED', 'COMPLETED']);
    }
    const before = await serverEvents(sessionId);
    const replay = await post(api, uid, '/evaluations/current', body, key);
    expect([replay.status, replay.headers.get('Idempotent-Replay')]).toEqual([200, 'true']);
    expect(await codeOf(await post(api, uid, '/evaluations/current', { ...body, baseVersion: session.stateVersion }))).toEqual([
      409,
      index < 6 ? 'INVALID_PHASE' : 'SESSION_ENDED',
    ]);
    expect(await serverEvents(sessionId)).toEqual(before);
  }, 60_000);

  it('B-08.1 a skipped evaluation is recorded as skipped', async () => {
    const api = app();
    const { uid, sessionId, attemptId } = await evaluating(api);
    await ok(evaluate(api, uid, { decision: 'SKIPPED', intent: null, explanation: null }));
    const { db } = studyFirestore();
    expect(await evaluations.get(db, [sessionId, attemptId])).toMatchObject({ status: 'SKIPPED' });
    expect(await evaluationResponses.get(db, [sessionId, attemptId])).toMatchObject({ decision: 'SKIPPED', intent: null, explanation: null });
    expect((await serverEvents(sessionId)).map((e) => e.eventType)).toContain('EVALUATION_SKIPPED');
  }, 60_000);

  it('B-08.2 SUBMITTED without intent and SKIPPED with intent answer 400', async () => {
    const api = app();
    const { uid, sessionId } = await evaluating(api);
    const before = await sessionDoc(sessionId);
    for (const changes of [
      { intent: null },
      { decision: 'SKIPPED' },
      { decision: 'SKIPPED', intent: null },
      { explanation: 'x'.repeat(1001) },
    ]) {
      expect(await codeOf(await evaluate(api, uid, changes))).toEqual([400, 'VALIDATION_FAILED']);
    }
    expect(await sessionDoc(sessionId)).toEqual(before);
  }, 60_000);

  it('B-08.3 evaluation drafts keep the highest draftSeq and never change stateVersion', async () => {
    const api = app();
    const { uid, sessionId, attemptId } = await evaluating(api);
    const before = await sessionDoc(sessionId);
    const save = (draftSeq: number, explanation: string | null, id = attemptId) =>
      send(api, 'PATCH', '/evaluations/current/draft', uid, { attemptId: id, draftSeq, intent: 'UNSURE', explanation });
    expect(DraftRes.parse(await ok(save(4, 'bản bốn')))).toEqual({ accepted: true, draftSeq: 4 });
    expect(DraftRes.parse(await ok(save(2, 'bản hai')))).toEqual({ accepted: false, draftSeq: 4 });
    const { evaluation } = EvaluationRes.parse(await ok(get(api, '/evaluations/current', uid)));
    expect([evaluation.draft, evaluation.draftSeq]).toEqual([{ intent: 'UNSURE', explanation: 'bản bốn' }, 4]);
    expect(await sessionDoc(sessionId)).toEqual(before);
    const other = (await attemptDocs(sessionId)).find((a) => a.attemptId !== attemptId)!.attemptId;
    expect(await codeOf(await save(5, null, other))).toEqual([409, 'INVALID_PHASE']);
    expect(await codeOf(await save(5, 'x'.repeat(1001)))).toEqual([400, 'VALIDATION_FAILED']);
  }, 60_000);
});

describe('pause and resume', () => {
  it('B-08.4 pause then resume keeps stage, phase and expiresAt; routes answer 409 SESSION_PAUSED while paused', async () => {
    at(0);
    const api = app();
    const { uid, sessionId, attemptId } = await reconsidering(api);
    const before = await viewOf(api, uid);
    const paused = SessionWithAckRes.parse(await ok(pause(api, uid))).session;
    expect(paused).toMatchObject({
      status: 'PAUSED',
      stage: 'TASK',
      currentPhase: 'RECONSIDERATION',
      currentAttemptId: attemptId,
      expiresAt: before.expiresAt,
      stateVersion: before.stateVersion + 1,
    });
    expect(await codeOf(await get(api, '/tasks/current', uid))).toEqual([409, 'SESSION_PAUSED']);
    expect(await codeOf(await post(api, uid, '/tasks/current/challenge', { attemptId }))).toEqual([409, 'SESSION_PAUSED']);
    const draft = { attemptId, phase: 'RECONSIDERATION', draftSeq: 1, draft: { answer: { type: 'Q1', optionId: null }, confidence: null } };
    expect(await codeOf(await send(api, 'PATCH', '/tasks/current/draft', uid, draft))).toEqual([409, 'SESSION_PAUSED']);
    expect(await codeOf(await pause(api, uid))).toEqual([409, 'SESSION_PAUSED']);

    at(120);
    const resumed = SessionRes.parse(await ok(resume(api, uid))).session;
    expect(resumed).toMatchObject({ status: 'ACTIVE', stage: 'TASK', currentPhase: 'RECONSIDERATION', expiresAt: before.expiresAt });
    expect(await sessionDoc(sessionId)).toMatchObject({ pausedAt: null, pauseCount: 1, pausedMsServer: 120_000 });
    const events = (await serverEvents(sessionId)).filter((e) => e.eventType === 'SESSION_PAUSED' || e.eventType === 'SESSION_RESUMED');
    expect(events.map((e) => [e.eventType, e.attemptId, e.clientActionTime.elapsedMs])).toEqual([
      ['SESSION_PAUSED', attemptId, 5000],
      ['SESSION_RESUMED', attemptId, 5000],
    ]);
    expect(await codeOf(await resume(api, uid))).toEqual([409, 'INVALID_PHASE']);
    at(0);
  }, 60_000);

  it('B-08.4 pausing during an evaluation blocks it until resume', async () => {
    const api = app();
    const { uid } = await evaluating(api);
    await ok(pause(api, uid));
    expect(await codeOf(await get(api, '/evaluations/current', uid))).toEqual([409, 'SESSION_PAUSED']);
    expect(await codeOf(await evaluate(api, uid))).toEqual([409, 'SESSION_PAUSED']);
    expect((await viewOf(api, uid)).stage).toBe('EVALUATION');
    await ok(resume(api, uid));
    await ok(evaluate(api, uid));
  }, 60_000);
});

describe('exit and expiry', () => {
  it('B-08.5 exit from a task ends EXITED with the open attempt INCOMPLETE and the rest NOT_REACHED', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    const key = randomUUID();
    const body = await timeBody(api, uid);
    const { session } = SessionWithAckRes.parse(await ok(post(api, uid, '/session/exit', { ...body, actionTime: actionTime(7) }, key)));
    expect(session).toMatchObject({ status: 'ENDED', stage: 'DEBRIEF', endReason: 'EXITED', currentAttemptId: null, currentPhase: null });
    const all = await attemptDocs(sessionId);
    expect(all.map((a) => a.outcome)).toEqual(['INCOMPLETE', ...Array(5).fill('NOT_REACHED')]);
    // What late events are accepted against.
    expect((await sessionDoc(sessionId)).events.lastAllocatedSequence).toEqual({ [EPOCH]: 7 });
    const events = await serverEvents(sessionId);
    expect(events.at(-1)).toMatchObject({ eventType: 'SESSION_ENDED', endReason: 'EXITED', clientActionTime: { lastAllocatedSequence: 7 } });
    const replay = await post(api, uid, '/session/exit', { ...body, actionTime: actionTime(7) }, key);
    expect([replay.status, replay.headers.get('Idempotent-Replay')]).toEqual([200, 'true']);
    expect(await codeOf(await exit(api, uid))).toEqual([410, 'SESSION_ENDED']);
  }, 60_000);

  it('B-08.5 exit during an evaluation from a pause keeps the answer COMPLETED and drops the evaluation', async () => {
    const api = app();
    const { uid, sessionId, attemptId } = await evaluating(api);
    await ok(pause(api, uid));
    const { session } = SessionWithAckRes.parse(await ok(exit(api, uid)));
    expect(session).toMatchObject({ status: 'ENDED', stage: 'DEBRIEF', currentEvaluationAttemptId: null });
    const { db } = studyFirestore();
    expect(await evaluations.get(db, [sessionId, attemptId])).toMatchObject({ status: 'INCOMPLETE' });
    expect(await attempts.get(db, [sessionId, attemptId])).toMatchObject({ outcome: 'COMPLETED' });
    expect((await sessionDoc(sessionId)).pausedAt).toBeNull();
  }, 60_000);

  it('B-08.6 exit from CREATED goes to COMPLETE without attempts', async () => {
    const api = app();
    const { uid, session } = await newSession(api);
    const res = await post(api, uid, '/session/exit', { baseVersion: 1, actionTime: null, pendingEvents: [] });
    const after = SessionWithAckRes.parse(await ok(res)).session;
    expect(after).toMatchObject({ status: 'ENDED', stage: 'COMPLETE', endReason: 'EXITED', startedAt: null });
    expect(await attemptDocs(session.sessionId)).toHaveLength(0);

    // The response is lost and the browser sends the same request again.
    const lost = await newSession(api);
    const key = randomUUID();
    const body = { baseVersion: 1, actionTime: null, pendingEvents: [] };
    await ok(post(api, lost.uid, '/session/exit', body, key));
    const retry = await post(api, lost.uid, '/session/exit', body, key);
    expect([retry.status, retry.headers.get('Idempotent-Replay')]).toEqual([200, 'true']);

    const task = await started(api);
    const noTime = { baseVersion: 2, actionTime: null, pendingEvents: [] };
    expect(await codeOf(await post(api, task.uid, '/session/exit', noTime))).toEqual([400, 'VALIDATION_FAILED']);
  }, 60_000);

  it('B-08.7 a request after expiresAt ends the session EXPIRED in the same transaction and answers 410', async () => {
    for (const late of [evaluate, pause, exit]) {
      at(0);
      const api = app();
      const { uid, sessionId, attemptId } = await evaluating(api);
      const view = await viewOf(api, uid);
      const bodies = {
        evaluate: { path: '/evaluations/current', body: await evaluationBody(api, uid) },
        pause: { path: '/session/pause', body: { baseVersion: view.stateVersion, actionTime: actionTime(), pendingEvents: [] } },
        exit: { path: '/session/exit', body: { baseVersion: view.stateVersion, actionTime: actionTime(), pendingEvents: [] } },
      };
      const { path, body } = bodies[late.name as keyof typeof bodies];
      at(20_000);
      expect(await codeOf(await post(api, uid, path, body))).toEqual([410, 'SESSION_ENDED']);
      expect(await sessionDoc(sessionId)).toMatchObject({ status: 'ENDED', endReason: 'EXPIRED' });
      expect(await evaluations.get(studyFirestore().db, [sessionId, attemptId])).toMatchObject({ status: 'INCOMPLETE' });
    }
    at(0);
  }, 90_000);

  it('B-08.7 acknowledging a debrief on an overdue session ends it first', async () => {
    at(0);
    const api = app();
    const { uid, sessionId } = await started(api);
    const view = await viewOf(api, uid);
    at(20_000);
    const body = { baseVersion: view.stateVersion, debriefVersion: fixture.config.versions.debrief };
    expect(await codeOf(await post(api, uid, '/debrief/acknowledge', body))).toEqual([409, 'VERSION_CONFLICT']);
    expect(await sessionDoc(sessionId)).toMatchObject({ status: 'ENDED', stage: 'DEBRIEF', endReason: 'EXPIRED' });
    at(0);
  }, 60_000);

  it('B-08.10 the end transition for 25 attempts and 100 events fits the write budget', async () => {
    const study = await seedStudy((bundle) => {
      const copies = Array.from({ length: 25 }, (_, i) => ({ source: bundle.questions[i % bundle.questions.length]!, id: `copy-${i}` }));
      return {
        ...bundle,
        config: { ...bundle.config, questionCount: 25 },
        questions: copies.map(({ source, id }) => ({ ...source, questionId: id })),
        challenges: copies.flatMap(({ source, id }) =>
          bundle.challenges.filter((c) => c.questionId === source.questionId).map((c) => ({ ...c, challengeId: `${id}-${c.challengeId}`.slice(0, 60), questionId: id })),
        ),
      };
    });
    const api = app({ STUDY_ID: study });
    const { uid, sessionId } = await started(api);
    const view = await viewOf(api, uid);
    const events = Array.from({ length: 100 }, (_, i) => ({
      eventId: randomUUID(),
      schemaVersion: '0.2',
      attemptId: view.currentAttemptId,
      phase: 'INITIAL',
      sequenceEpochId: EPOCH,
      sequenceNumber: i + 1,
      clockSegmentId: EPOCH,
      clientTimestamp: NOW.toISOString(),
      elapsedMs: i,
      eventType: 'CONFIDENCE_SELECTED',
      payload: { previousValue: null, value: 3 },
    }));
    const body = { baseVersion: view.stateVersion, actionTime: actionTime(100), pendingEvents: events };
    const { eventAck } = SessionWithAckRes.parse(await ok(post(api, uid, '/session/exit', body)));
    expect(eventAck.acceptedIds).toHaveLength(100);
    const all = await attemptDocs(sessionId);
    expect(all.map((a) => a.outcome)).toEqual(['INCOMPLETE', ...Array(24).fill('NOT_REACHED')]);
    // 25 attempts, 100 events, one attempt count, the session, its event and the operation record.
    expect(25 + 100 + 1 + 1 + 1 + 1).toBeLessThan(WRITE_BUDGET);
  }, 90_000);
});
