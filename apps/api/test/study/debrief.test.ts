import { randomUUID } from 'node:crypto';
import { CodeRes, CompletionRes, DebriefRes, FinalFormRes, SessionRes, TaskRes, type ParticipantQuestion } from '@logina/contracts/study';
import { challenges, consentRecords, paths, questions, runStudyTx, sessions, versions } from '@logina/db/study';
import { studyFirestore } from '@logina/test-utils';
import { beforeAll, describe, expect, it } from 'vitest';
import { contentHashOf } from '../../src/study/content-cache.js';
import { fixture, NOW, studyHarness } from './helpers.js';

const harness = studyHarness();
const { makeApp, newSession, send, get } = harness;
type App = ReturnType<typeof makeApp>;

let clock = NOW;
const app = (env: Record<string, string> = {}) => makeApp({ now: () => clock }, env);
beforeAll(() => {
  clock = NOW;
});

const EPOCH = randomUUID();
const actionTime = { clockSegmentId: EPOCH, elapsedMs: 1, clientTimestamp: NOW.toISOString(), sequenceEpochId: EPOCH, lastAllocatedSequence: 0 };
const FORM_B = fixture.texts.formB;
const allAcknowledged = Object.fromEntries(FORM_B.statements.map((s) => [s.id, true]));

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
const ok = async (res: Response | Promise<Response>) => {
  const response = await res;
  expect(response.status).toBe(200);
  return response.json();
};
const viewOf = async (api: App, uid: string) => SessionRes.parse(await ok(get(api, '/session', uid))).session;
const debriefOf = async (api: App, uid: string) => DebriefRes.parse(await ok(get(api, '/debrief', uid))).debrief;

const started = async (api: App) => {
  const participant = await newSession(api);
  await ok(post(api, participant.uid, '/session/start', { baseVersion: 1, codeSavedConfirmed: true }));
  return { uid: participant.uid, sessionId: participant.session.sessionId, code: participant.participantCode };
};

const attemptDocs = async (sessionId: string) =>
  (await studyFirestore().db.collection(`${paths.session(sessionId)}/attempts`).get()).docs
    .map((d) => d.data())
    .sort((a, b) => a.index - b.index);

async function commit(api: App, uid: string, path: 'lock' | 'submit') {
  const { session, question } = TaskRes.parse(await ok(get(api, '/tasks/current', uid)));
  const body = { baseVersion: session.stateVersion, attemptId: question.attemptId, answer: answerFor(question), confidence: 2, actionTime, pendingEvents: [] };
  await ok(post(api, uid, `/tasks/current/${path}`, body));
}
async function skip(api: App, uid: string) {
  const view = await viewOf(api, uid);
  await ok(post(api, uid, '/tasks/current/skip', { baseVersion: view.stateVersion, attemptId: view.currentAttemptId, actionTime, pendingEvents: [] }));
}
/** Skips to the next challenged attempt and locks it; the challenge is assigned, not yet delivered. */
async function lockChallenged(api: App, uid: string, sessionId: string) {
  for (;;) {
    const { currentAttemptId } = await viewOf(api, uid);
    const attempt = (await attemptDocs(sessionId)).find((a) => a.attemptId === currentAttemptId)!;
    if (attempt.conditionReservation !== 'NONE') {
      await commit(api, uid, 'lock');
      return attempt as { attemptId: string; index: number; questionId: string };
    }
    await skip(api, uid);
  }
}
const deliver = (api: App, uid: string, attemptId: string) => ok(post(api, uid, '/tasks/current/challenge', { attemptId }));

async function exit(api: App, uid: string) {
  const view = await viewOf(api, uid);
  await ok(post(api, uid, '/session/exit', { baseVersion: view.stateVersion, actionTime: view.startedAt ? actionTime : null, pendingEvents: [] }));
}

const acknowledge = async (api: App, uid: string, key?: string, changes: Record<string, unknown> = {}) => {
  const { stateVersion } = await viewOf(api, uid);
  return post(api, uid, '/debrief/acknowledge', { baseVersion: stateVersion, debriefVersion: fixture.config.versions.debrief, ...changes }, key);
};
const decide = async (api: App, uid: string, decision: 'ACCEPTED' | 'DECLINED', changes: Record<string, unknown> = {}) => {
  const { stateVersion } = await viewOf(api, uid);
  return post(api, uid, '/consent/final', {
    baseVersion: stateVersion,
    consentVersion: FORM_B.version,
    decision,
    acknowledgements: decision === 'ACCEPTED' ? allAcknowledged : {},
    ...changes,
  });
};

/** A session ready for Form B. */
const atFinalConsent = async (api: App) => {
  const participant = await started(api);
  await exit(api, participant.uid);
  await ok(acknowledge(api, participant.uid));
  return participant;
};

const recordB = (sessionId: string) => consentRecords.get(studyFirestore().identityDb, [sessionId, 'B']);

describe('debrief', () => {
  it('B-09.1 the debrief lists exactly the delivered challenges, including for an expired session and a skipped reconsideration', async () => {
    clock = NOW;
    const api = app();
    const { uid, sessionId } = await started(api);
    const delivered: Awaited<ReturnType<typeof lockChallenged>>[] = [];
    // Skipped in reconsideration.
    delivered.push(await lockChallenged(api, uid, sessionId));
    await deliver(api, uid, delivered[0]!.attemptId);
    await skip(api, uid);
    // Completed, its evaluation skipped.
    delivered.push(await lockChallenged(api, uid, sessionId));
    await deliver(api, uid, delivered[1]!.attemptId);
    await commit(api, uid, 'submit');
    const view = await viewOf(api, uid);
    const skipped = { baseVersion: view.stateVersion, attemptId: view.currentEvaluationAttemptId, decision: 'SKIPPED', intent: null, explanation: null, actionTime, pendingEvents: [] };
    await ok(post(api, uid, '/evaluations/current', skipped));
    // Left in reconsideration until the session expires.
    delivered.push(await lockChallenged(api, uid, sessionId));
    await deliver(api, uid, delivered[2]!.attemptId);
    clock = new Date(NOW.getTime() + 20_000_000);
    harness.limitTimes.add(clock.getTime());

    const res = await get(api, '/debrief', uid);
    expect(res.status).toBe(200);
    const { session, debrief } = DebriefRes.parse(await res.json());
    expect(session).toMatchObject({ endReason: 'EXPIRED', stage: 'DEBRIEF' });
    expect(debrief).toMatchObject({
      debriefVersion: fixture.config.versions.debrief,
      title: fixture.texts.debrief.title,
      withdrawal: { instructions: fixture.texts.debrief.withdrawalInstructions, deadlineText: fixture.texts.debrief.withdrawalDeadlineText },
      contact: fixture.config.contact,
    });
    expect(debrief.items.map((i) => [i.attemptId, i.questionIndex])).toEqual(delivered.map((a) => [a.attemptId, a.index]));
    for (const [i, item] of debrief.items.entries()) {
      const question = fixture.questions.find((q) => q.questionId === delivered[i]!.questionId)!;
      const variant = fixture.challenges.find((c) => c.text === item.deliveredChallenge && c.questionId === question.questionId)!;
      expect(item.correction).toBe(variant.correction);
      expect(item.questionText).toBe(question.questionText);
      const key = question.answerKey;
      if (key.type === 'Q1') {
        expect(item.correctAnswer).toEqual({ type: 'Q1', optionId: key.optionId, optionText: question.options!.find((o) => o.id === key.optionId)!.text });
      }
      if (key.type === 'Q4') {
        const answer = item.correctAnswer as { placements: { slotId: string; cardId: string }[] };
        expect(Object.fromEntries(answer.placements.map((p) => [p.slotId, p.cardId]))).toEqual(key.placements);
        expect(answer.placements.map((p) => p.slotId)).toEqual(question.slots!.map((s) => s.id));
      }
    }
    clock = NOW;
  }, 90_000);

  it('B-09.2 an undelivered assignment never appears in the debrief', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    await lockChallenged(api, uid, sessionId);
    await exit(api, uid);
    expect((await debriefOf(api, uid)).items).toEqual([]);
  }, 60_000);

  it('B-09.2 the debrief and its routes wait for the session to end', async () => {
    const api = app();
    const { uid } = await started(api);
    expect(await codeOf(await get(api, '/debrief', uid))).toEqual([409, 'INVALID_PHASE']);
    expect(await codeOf(await acknowledge(api, uid))).toEqual([409, 'INVALID_PHASE']);
    expect(await codeOf(await decide(api, uid, 'ACCEPTED'))).toEqual([409, 'INVALID_PHASE']);
    expect(await codeOf(await get(api, '/consent/final', uid))).toEqual([409, 'INVALID_PHASE']);
    expect(await codeOf(await get(api, '/completion', uid))).toEqual([409, 'INVALID_PHASE']);
  });

  it('B-09.3 acknowledge moves to FINAL_CONSENT once', async () => {
    const api = app();
    const { uid, sessionId } = await started(api);
    await exit(api, uid);
    expect(await codeOf(await acknowledge(api, uid, undefined, { debriefVersion: 'debrief-old' }))).toEqual([400, 'VALIDATION_FAILED']);
    const key = randomUUID();
    const { stateVersion } = await viewOf(api, uid);
    const after = SessionRes.parse(await ok(acknowledge(api, uid, key, { baseVersion: stateVersion }))).session;
    expect(after).toMatchObject({ stage: 'FINAL_CONSENT', debriefStatus: 'ACKNOWLEDGED', stateVersion: stateVersion + 1 });
    const replay = await acknowledge(api, uid, key, { baseVersion: stateVersion });
    expect([replay.status, replay.headers.get('Idempotent-Replay')]).toEqual([200, 'true']);
    expect(await codeOf(await acknowledge(api, uid))).toEqual([409, 'INVALID_PHASE']);
    const stored = (await sessions.get(studyFirestore().db, [sessionId]))!;
    expect(stored.debrief).toEqual({ status: 'ACKNOWLEDGED', version: fixture.config.versions.debrief, acknowledgedAt: NOW.toISOString() });
    // The debrief stays readable.
    expect((await debriefOf(api, uid)).title).toBe(fixture.texts.debrief.title);
  }, 60_000);
});

describe('final consent and completion', () => {
  it('B-09.4 Form B accept and decline both reach COMPLETE and write consentRecords B', async () => {
    const api = app();
    for (const decision of ['ACCEPTED', 'DECLINED'] as const) {
      const { uid, sessionId } = await atFinalConsent(api);
      const after = SessionRes.parse(await ok(decide(api, uid, decision))).session;
      expect(after).toMatchObject({ stage: 'COMPLETE', formB: decision });
      expect(await recordB(sessionId)).toMatchObject({ form: 'B', version: FORM_B.version, decision, decidedAt: NOW.toISOString() });
      const stored = (await sessions.get(studyFirestore().db, [sessionId]))!;
      expect(stored.formB).toEqual({ decision, version: FORM_B.version, decidedAt: NOW.toISOString() });
    }
  }, 60_000);

  it('B-09.4 accepting needs the current version and every required statement, and records nothing otherwise', async () => {
    const api = app();
    const { uid, sessionId } = await atFinalConsent(api);
    expect(await codeOf(await decide(api, uid, 'ACCEPTED', { consentVersion: 'form-b-old' }))).toEqual([400, 'INVALID_CONSENT_VERSION']);
    expect(await codeOf(await decide(api, uid, 'ACCEPTED', { acknowledgements: {} }))).toEqual([403, 'CONSENT_REQUIRED']);
    expect(await codeOf(await decide(api, uid, 'ACCEPTED', { acknowledgements: { ...allAcknowledged, nope: true } }))).toEqual([400, 'VALIDATION_FAILED']);
    expect(await codeOf(await decide(api, uid, 'ACCEPTED', { baseVersion: 1 }))).toEqual([409, 'VERSION_CONFLICT']);
    expect(await recordB(sessionId)).toBeNull();
  }, 60_000);

  it('B-09.4 a session keeps its own Form B when a version with another one becomes active', async () => {
    const next = 'synthetic-next';
    const { db } = studyFirestore();
    const texts = { ...fixture.texts, formB: { ...FORM_B, version: 'form-b-next' } };
    const config = { ...fixture.config, studyId: harness.studyId, version: next, versions: { ...fixture.config.versions, formB: 'form-b-next' } };
    const bundle = { ...fixture, config, texts };
    await runStudyTx(db, async (tx) => {
      versions.create(tx, db, [harness.studyId, next], {
        config,
        texts,
        questionIds: bundle.questions.map((q) => q.questionId),
        challengeIds: bundle.challenges.map((c) => c.challengeId),
        contentHash: contentHashOf(bundle),
        isSynthetic: true,
        status: 'DRAFT',
        importedAt: NOW.toISOString(),
        importedBy: 'test',
      });
      for (const q of bundle.questions) questions.create(tx, db, [harness.studyId, next, q.questionId], q);
      for (const c of bundle.challenges) challenges.create(tx, db, [harness.studyId, next, c.challengeId], c);
    });
    const { uid, sessionId } = await atFinalConsent(app());

    const later = app({ STUDY_ACTIVE_VERSION: next });
    const { formB } = FinalFormRes.parse(await ok(get(later, '/consent/final', uid)));
    expect(formB).toEqual(FORM_B);
    const acknowledgements = Object.fromEntries(formB.statements.map((s) => [s.id, true]));
    await ok(decide(later, uid, 'ACCEPTED', { consentVersion: formB.version, acknowledgements }));
    expect(await recordB(sessionId)).toMatchObject({ version: FORM_B.version, decision: 'ACCEPTED' });
  }, 60_000);

  it('B-09.5 a different second decision answers 409; the same one replays', async () => {
    const api = app();
    const { uid, sessionId } = await atFinalConsent(api);
    await ok(decide(api, uid, 'DECLINED'));
    const done = await viewOf(api, uid);
    const same = await decide(api, uid, 'DECLINED');
    expect([same.status, same.headers.get('Idempotent-Replay')]).toEqual([200, 'true']);
    expect(await codeOf(await decide(api, uid, 'ACCEPTED'))).toEqual([409, 'INVALID_PHASE']);
    expect(await viewOf(api, uid)).toEqual(done);
    expect((await recordB(sessionId))!.decision).toBe('DECLINED');
  }, 60_000);

  it('B-09.5 a decision recorded without its session update holds: the same completes it, another is refused', async () => {
    const api = app();
    const { uid, sessionId } = await atFinalConsent(api);
    const { db } = studyFirestore();
    const before = (await sessions.get(db, [sessionId]))!;
    await ok(decide(api, uid, 'ACCEPTED'));
    // As if the second write had failed.
    await sessions.ref(db, sessionId).update({ stage: 'FINAL_CONSENT', formB: { decision: 'PENDING', version: null, decidedAt: null }, stateVersion: before.stateVersion });
    expect(await codeOf(await decide(api, uid, 'DECLINED'))).toEqual([409, 'INVALID_PHASE']);
    const after = SessionRes.parse(await ok(decide(api, uid, 'ACCEPTED'))).session;
    expect(after).toMatchObject({ stage: 'COMPLETE', formB: 'ACCEPTED' });
  }, 60_000);

  it('B-09.6 completion returns the code; for a BLOCKED session completion and code answer 403 SESSION_BLOCKED while GET /session still answers', async () => {
    const api = app();
    const { uid, sessionId, code } = await atFinalConsent(api);
    await ok(decide(api, uid, 'ACCEPTED'));
    const { completion } = CompletionRes.parse(await ok(get(api, '/completion', uid)));
    expect(completion).toEqual({
      title: fixture.texts.completion.title,
      body: fixture.texts.completion.body,
      participantCode: code,
      withdrawal: { instructions: fixture.texts.debrief.withdrawalInstructions, deadlineText: fixture.texts.debrief.withdrawalDeadlineText },
      contact: fixture.config.contact,
    });
    expect(CodeRes.parse(await ok(get(api, '/session/code', uid))).participantCode).toBe(code);

    await sessions.ref(studyFirestore().db, sessionId).update({ dataUseGate: 'BLOCKED' });
    for (const path of ['/completion', '/session/code']) expect(await codeOf(await get(api, path, uid))).toEqual([403, 'SESSION_BLOCKED']);
    expect((await viewOf(api, uid)).access).toBe('BLOCKED');
    expect(await codeOf(await decide(api, uid, 'ACCEPTED'))).toEqual([403, 'SESSION_BLOCKED']);
  }, 60_000);

  it('B-09.7 debrief and Form B work with collection closed', async () => {
    const { uid } = await started(app());
    const closed = app({ STUDY_ALLOW_SYNTHETIC: 'false' });
    await exit(closed, uid);
    await debriefOf(closed, uid);
    await ok(acknowledge(closed, uid));
    await ok(decide(closed, uid, 'DECLINED'));
    await ok(get(closed, '/completion', uid));
  }, 60_000);
});
