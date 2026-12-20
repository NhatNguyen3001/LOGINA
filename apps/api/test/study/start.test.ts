import { randomUUID } from 'node:crypto';
import { DraftRes, SessionRes, TaskRes } from '@logina/contracts/study';
import { allocations, assignments, attempts, drafts, paths, sessions } from '@logina/db/study';
import { studyFirestore } from '@logina/test-utils';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fixture, NOW, studyHarness } from './helpers.js';

const harness = studyHarness();
const { makeApp, newSession, send, get } = harness;
type App = ReturnType<typeof makeApp>;

let clock = NOW;
const app = (overrides: Parameters<typeof makeApp>[0] = {}, env: Record<string, string> = {}) =>
  makeApp({ now: () => clock, ...overrides }, env);
beforeAll(() => {
  clock = NOW;
});

const startRequest = (api: App, uid: string, body: unknown = { baseVersion: 1, codeSavedConfirmed: true }, key: string = randomUUID()) =>
  send(api, 'POST', '/session/start', uid, body, { 'Idempotency-Key': key });

const started = async (api: App) => {
  const participant = await newSession(api);
  const res = await startRequest(api, participant.uid);
  expect(res.status).toBe(200);
  return { uid: participant.uid, ...SessionRes.parse(await res.json()) };
};

const task = async (api: App, uid: string) => TaskRes.parse(await (await get(api, '/tasks/current', uid)).json());
const codeOf = async (res: Response) => [res.status, ((await res.json()) as { code: string }).code];

const stored = async (sessionId: string) => {
  const { db } = studyFirestore();
  const collection = async (name: string) => (await db.collection(`${paths.session(sessionId)}/${name}`).get()).docs.map((d) => d.data());
  return {
    session: (await sessions.get(db, [sessionId]))!,
    allocation: await allocations.get(db, [sessionId]),
    attempts: (await collection('attempts')).sort((a, b) => a.index - b.index),
    events: (await collection('serverEvents')).sort((a, b) => a.serverSequence - b.serverSequence),
    operations: await collection('operations'),
  };
};

/** Start randomises; tests that need one question type move the current attempt to it. */
async function moveTo(sessionId: string, type: string, phase = 'INITIAL_ANSWERING') {
  const { db } = studyFirestore();
  const target = (await stored(sessionId)).attempts.find((a) => a.type === type)!;
  await attempts.ref(db, sessionId, target.attemptId).update({ phase });
  await sessions.ref(db, sessionId).update({ currentAttemptId: target.attemptId, currentPhase: phase });
  return target;
}

const answerFor = (question: ReturnType<typeof TaskRes.parse>['question']) => {
  const { interaction } = question;
  if (interaction.type === 'Q1') return { type: 'Q1', optionId: interaction.options[0]!.id };
  if (interaction.type === 'Q4') return { type: 'Q4', placements: { [interaction.slots[0]!.id]: interaction.cards[0]!.id } };
  const blank = interaction.segments.find((s) => s.type === 'BLANK')!;
  return { type: 'Q5', responses: { [(blank as { id: string }).id]: 'nháp' } };
};

const saveDraft = (api: App, uid: string, body: unknown) => send(api, 'PATCH', '/tasks/current/draft', uid, body);

describe('POST /session/start', () => {
  it('B-05.5 start writes allocation, 6 attempts and SESSION_STARTED; stateVersion 2; expiresAt = startedAt + 10800 s', async () => {
    const api = app();
    const { session } = await started(api);
    expect(session).toMatchObject({
      status: 'ACTIVE',
      stage: 'TASK',
      stateVersion: 2,
      startedAt: NOW.toISOString(),
      expiresAt: new Date(NOW.getTime() + 10_800_000).toISOString(),
      currentPhase: 'INITIAL_ANSWERING',
      totalQuestions: 6,
    });
    const after = await stored(session.sessionId);
    expect(after.allocation!.attempts).toHaveLength(6);
    expect(after.attempts.map((a) => a.attemptId)).toEqual(after.allocation!.attempts.map((a) => a.attemptId));
    expect(after.attempts.map((a) => a.phase)).toEqual(['INITIAL_ANSWERING', ...Array(5).fill('NOT_STARTED')]);
    expect(after.attempts[0]).toMatchObject({ outcome: null, flags: [], eventCount: 0 });
    expect(session.currentAttemptId).toBe(after.attempts[0]!.attemptId);
    const count = (condition: string) => after.attempts.filter((a) => a.conditionReservation === condition).length;
    expect([count('CC'), count('MC'), count('NONE')]).toEqual([2, 2, 2]);
    expect(after.events.map((e) => [e.eventType, e.serverSequence, e.stateVersion])).toEqual([
      ['SESSION_CREATED', 1, 1],
      ['SESSION_STARTED', 2, 2],
    ]);
    expect(after.session.serverSequence).toBe(2);
  });

  it('B-05.6 start replay with the same key writes nothing new', async () => {
    const api = app();
    const { uid, session } = await newSession(api);
    const key = randomUUID();
    const first = SessionRes.parse(await (await startRequest(api, uid, undefined, key)).json());
    const before = await stored(session.sessionId);

    const replay = await startRequest(api, uid, undefined, key);
    expect(replay.status).toBe(200);
    expect(replay.headers.get('Idempotent-Replay')).toBe('true');
    expect(SessionRes.parse(await replay.json())).toEqual(first);
    expect(await stored(session.sessionId)).toEqual(before);

    expect(await codeOf(await startRequest(api, uid, { baseVersion: 2, codeSavedConfirmed: true }, key))).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
    expect(await codeOf(await startRequest(api, uid, { baseVersion: 2, codeSavedConfirmed: true }))).toEqual([409, 'INVALID_PHASE']);
    expect(await stored(session.sessionId)).toEqual(before);
  });

  it('B-05.6 two starts at once allocate once', async () => {
    const api = app();
    const { uid, session } = await newSession(api);
    const statuses = (await Promise.all([startRequest(api, uid), startRequest(api, uid)])).map((r) => r.status);
    expect(statuses.sort()).toEqual([200, 409]);
    expect((await stored(session.sessionId)).events).toHaveLength(2);
  });

  it('B-05.7 start with a stale baseVersion answers 409 VERSION_CONFLICT with currentStateVersion', async () => {
    const api = app();
    const { uid, session } = await newSession(api);
    const res = await startRequest(api, uid, { baseVersion: 0, codeSavedConfirmed: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'VERSION_CONFLICT', currentStateVersion: 1 });
    expect((await stored(session.sessionId)).allocation).toBeNull();
  });

  it('B-05.7 start needs the collection gate, a confirmation, a key and a session', async () => {
    const api = app();
    const { uid, session } = await newSession(api);
    const closed = app({}, { STUDY_ALLOW_SYNTHETIC: 'false' });
    expect(await codeOf(await startRequest(closed, uid))).toEqual([403, 'COLLECTION_CLOSED']);
    expect(await codeOf(await startRequest(api, uid, { baseVersion: 1, codeSavedConfirmed: false }))).toEqual([400, 'VALIDATION_FAILED']);
    expect(await codeOf(await startRequest(api, uid, undefined, 'not-a-uuid'))).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
    expect(await codeOf(await startRequest(api, harness.newUid()))).toEqual([404, 'SESSION_NOT_FOUND']);
    expect((await stored(session.sessionId)).allocation).toBeNull();
  });
});

describe('GET /tasks/current', () => {
  it('B-05.8 getTask returns the persisted display order and no answerKey, condition, accepted or uid', async () => {
    const api = app();
    const { uid, session } = await started(api);
    const { allocation } = await stored(session.sessionId);
    for (const type of ['Q1', 'Q4', 'Q5']) {
      const attempt = await moveTo(session.sessionId, type);
      const res = await get(api, '/tasks/current', uid);
      expect(res.status).toBe(200);
      const text = await res.text();
      const { question } = TaskRes.parse(JSON.parse(text));
      const plan = allocation!.attempts.find((a) => a.attemptId === attempt.attemptId)!;
      expect(question).toMatchObject({ attemptId: attempt.attemptId, questionIndex: plan.index, totalQuestions: 6, type, draftSeq: 0, challenge: null });
      const { interaction } = question;
      if (interaction.type === 'Q1') expect(interaction.options.map((o) => o.id)).toEqual(plan.displayOrder.optionIds);
      if (interaction.type === 'Q4') {
        expect(interaction.slots.map((s) => s.id)).toEqual(plan.displayOrder.slotIds);
        expect(interaction.cards.map((c) => c.id)).toEqual(plan.displayOrder.cardIds);
      }
      for (const hidden of ['answerKey', 'condition', 'accepted', 'explanation', uid]) expect(text).not.toContain(hidden);
      expect(await (await get(api, '/tasks/current', uid)).text()).toBe(text);
    }
  });

  it('B-05.8 reconsideration returns the assigned challenge text and the final draft', async () => {
    const api = app();
    const { uid, session } = await started(api);
    const { db } = studyFirestore();
    const attempt = await moveTo(session.sessionId, 'Q1', 'RECONSIDERATION');
    const challenge = fixture.challenges.find((c) => c.questionId === attempt.questionId)!;
    await assignments.ref(db, session.sessionId, attempt.attemptId).set({
      assignmentId: 'sca_00000000000000000000000000',
      attemptId: attempt.attemptId,
      condition: challenge.condition,
      challengeId: challenge.challengeId,
      challengeVersion: challenge.version,
      allocationPolicyVersion: fixture.config.versions.allocationPolicy,
      assignedAt: NOW,
    });
    const { question } = await task(api, uid);
    expect(question.challenge).toEqual({ assignmentId: 'sca_00000000000000000000000000', text: challenge.text });
    expect(question.phase).toBe('RECONSIDERATION');
    const text = await (await get(api, '/tasks/current', uid)).text();
    for (const hidden of ['condition', challenge.challengeId, challenge.correction]) expect(text).not.toContain(hidden);
  });

  it('B-05.8 getTask before Start answers 409 INVALID_PHASE', async () => {
    const api = app();
    const { uid } = await newSession(api);
    expect(await codeOf(await get(api, '/tasks/current', uid))).toEqual([409, 'INVALID_PHASE']);
  });

  it('B-05.12 evidence images get a signed URL only for the current question', async () => {
    const signUrl = vi.fn(async (object: string, ttl: number) => `fake-signed://${object}?ttl=${ttl}`);
    const api = app({ signUrl });
    const { uid, session } = await started(api);
    const image = fixture.questions.find((q) => q.evidence.some((e) => e.type === 'CHART' || e.type === 'IMAGE'))!;
    const asset = image.evidence.find((e) => e.type === 'CHART' || e.type === 'IMAGE') as { assetUrl: string };
    const { db } = studyFirestore();
    const { attempts: all } = await stored(session.sessionId);
    const show = async (questionId: string) => {
      const target = all.find((a) => a.questionId === questionId)!;
      await sessions.ref(db, session.sessionId).update({ currentAttemptId: target.attemptId });
      signUrl.mockClear();
      return (await get(api, '/tasks/current', uid)).text();
    };
    const plain = fixture.questions.find((q) => q.evidence.every((e) => e.type === 'TEXT' || e.type === 'TABLE'))!;
    expect(await show(plain.questionId)).not.toContain(asset.assetUrl);
    expect(signUrl).not.toHaveBeenCalled();
    expect(await show(image.questionId)).toContain(`fake-signed://${asset.assetUrl}?ttl=900`);
    expect(signUrl.mock.calls).toEqual([[asset.assetUrl, 900]]);
  });
});

describe('PATCH /tasks/current/draft', () => {
  it('B-05.9 a draft with a higher draftSeq is stored, a lower one is ignored, stateVersion unchanged', async () => {
    const api = app();
    const { uid, session } = await started(api);
    for (const type of ['Q1', 'Q4', 'Q5']) {
      const attempt = await moveTo(session.sessionId, type);
      const { question } = await task(api, uid);
      const body = { attemptId: attempt.attemptId, phase: 'INITIAL_ANSWERING', draftSeq: 3, draft: { answer: answerFor(question), confidence: 2 } };
      expect(DraftRes.parse(await (await saveDraft(api, uid, body)).json())).toEqual({ accepted: true, draftSeq: 3 });
      for (const draftSeq of [2, 3]) {
        const stale = { ...body, draftSeq, draft: { ...body.draft, confidence: 4 } };
        expect(DraftRes.parse(await (await saveDraft(api, uid, stale)).json())).toEqual({ accepted: false, draftSeq: 3 });
      }
      expect((await task(api, uid)).question).toMatchObject({ draft: body.draft, draftSeq: 3 });
    }
    const after = await stored(session.sessionId);
    expect(after.session.stateVersion).toBe(2);
    expect(after.events).toHaveLength(2);
  });

  it('B-05.9 a wrong attempt or phase is 409 INVALID_PHASE and an answer that does not fit is 400', async () => {
    const api = app();
    const { uid, session } = await started(api);
    const attempt = await moveTo(session.sessionId, 'Q1');
    const body = { attemptId: attempt.attemptId, phase: 'INITIAL_ANSWERING', draftSeq: 1, draft: { answer: { type: 'Q1', optionId: null }, confidence: null } };
    const other = (await stored(session.sessionId)).attempts.find((a) => a.attemptId !== attempt.attemptId)!;
    expect(await codeOf(await saveDraft(api, uid, { ...body, attemptId: other.attemptId }))).toEqual([409, 'INVALID_PHASE']);
    expect(await codeOf(await saveDraft(api, uid, { ...body, phase: 'RECONSIDERATION' }))).toEqual([409, 'INVALID_PHASE']);
    const unknown = { ...body, draft: { answer: { type: 'Q1', optionId: 'nope' }, confidence: null } };
    expect(await codeOf(await saveDraft(api, uid, unknown))).toEqual([400, 'INVALID_ANSWER']);
    expect(await drafts.get(studyFirestore().db, [session.sessionId, attempt.attemptId, 'INITIAL'])).toBeNull();
  });
});

describe('expiry', () => {
  const after = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

  it('B-05.10 a session past expiresAt is ENDED / EXPIRED on GET /session', async () => {
    clock = NOW;
    const api = app();
    const { uid, session } = await started(api);
    clock = after(10_799);
    expect(SessionRes.parse(await (await get(api, '/session', uid)).json()).session.status).toBe('ACTIVE');
    clock = after(10_800);
    const ended = SessionRes.parse(await (await get(api, '/session', uid)).json()).session;
    expect(ended).toMatchObject({ status: 'ENDED', stage: 'DEBRIEF', endReason: 'EXPIRED', stateVersion: 3, currentAttemptId: null, currentPhase: null });
    await get(api, '/session', uid);
    const data = await stored(session.sessionId);
    expect(data.attempts.map((a) => a.outcome)).toEqual(['INCOMPLETE', ...Array(5).fill('NOT_REACHED')]);
    expect(data.attempts.every((a) => a.phase === 'CLOSED')).toBe(true);
    expect(data.events.map((e) => e.eventType)).toEqual(['SESSION_CREATED', 'SESSION_STARTED', 'SESSION_ENDED']);
    expect(data.events[2]).toMatchObject({ endReason: 'EXPIRED', serverSequence: 3, stateVersion: 3, status: 'ENDED' });
    expect((await get(api, '/session/code', uid)).status).toBe(200);
    clock = NOW;
  });

  it('B-05.10 a request after expiry ends the session in the same transaction and answers 410', async () => {
    for (const late of [
      (api: App, uid: string) => get(api, '/tasks/current', uid),
      (api: App, uid: string, attemptId: string) =>
        saveDraft(api, uid, { attemptId, phase: 'INITIAL_ANSWERING', draftSeq: 1, draft: { answer: { type: 'Q5', responses: {} }, confidence: null } }),
    ]) {
      clock = NOW;
      const api = app();
      const { uid, session } = await started(api);
      clock = after(20_000);
      expect(await codeOf(await late(api, uid, session.currentAttemptId!))).toEqual([410, 'SESSION_ENDED']);
      const data = await stored(session.sessionId);
      expect(data.session).toMatchObject({ status: 'ENDED', endReason: 'EXPIRED', stateVersion: 3 });
      expect(data.events).toHaveLength(3);
    }
    clock = NOW;
  });
});
