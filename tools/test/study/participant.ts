import { randomUUID } from 'node:crypto';
import { ChallengeRes, SessionRes, TaskRes } from '@logina/contracts/study';
import { consentRecords, participantCodes, sessionIdentities, studyCounters, tombstones, withdrawalRequests } from '@logina/db/study';
import { studyFirestore } from '@logina/test-utils';
import { expect } from 'vitest';
import { fixture, NOW, type studyHarness } from '../../../apps/api/test/study/helpers.js';

/** One synthetic participant through the real study API. */

export type Harness = ReturnType<typeof studyHarness>;
export type App = ReturnType<Harness['makeApp']>;

const EPOCH = randomUUID();
const SEGMENT = randomUUID();
const actionTime = (lastAllocatedSequence: number) => ({
  clockSegmentId: SEGMENT,
  elapsedMs: 9000,
  clientTimestamp: new Date(NOW.getTime() + 9000).toISOString(),
  sequenceEpochId: EPOCH,
  lastAllocatedSequence,
});

export async function participant(harness: Harness, api: App, decision: 'ACCEPTED' | 'DECLINED' | 'PENDING') {
  const { newSession, send, get } = harness;
  const created = await newSession(api);
  const { uid } = created;
  const post = async (path: string, body: unknown) => {
    const res = await send(api, 'POST', path, uid, body, { 'Idempotency-Key': randomUUID() });
    expect(res.status, `${path} ${await res.clone().text()}`).toBe(200);
    return res.json();
  };
  const viewOf = async () => SessionRes.parse(await (await get(api, '/session', uid)).json()).session;
  const taskOf = async () => TaskRes.parse(await (await get(api, '/tasks/current', uid)).json());

  await post('/session/start', { baseVersion: 1, codeSavedConfirmed: true });
  // Skips to the first challenged Q1, locks it and sees the challenge.
  for (;;) {
    const { session, question } = await taskOf();
    const { attemptId } = question;
    const stored = await studyFirestore().db.doc(`studySessions/${session.sessionId}/attempts/${attemptId}`).get();
    if (stored.get('conditionReservation') !== 'NONE' && question.interaction.type === 'Q1') break;
    await post('/tasks/current/skip', { baseVersion: session.stateVersion, attemptId, actionTime: actionTime(0), pendingEvents: [] });
  }
  const { session, question } = await taskOf();
  const { attemptId } = question;
  if (question.interaction.type !== 'Q1') throw new Error('expected Q1');
  const optionId = question.interaction.options[0]!.id;
  const event = (sequenceNumber: number, phase: string, eventType: string, payload: unknown) => ({
    eventId: randomUUID(),
    schemaVersion: '0.2',
    attemptId,
    phase,
    sequenceEpochId: EPOCH,
    sequenceNumber,
    clockSegmentId: SEGMENT,
    clientTimestamp: new Date(NOW.getTime() + sequenceNumber * 1000).toISOString(),
    elapsedMs: sequenceNumber * 1000,
    eventType,
    payload,
  });
  await post('/tasks/current/lock', {
    baseVersion: session.stateVersion,
    attemptId,
    answer: { type: 'Q1', optionId },
    confidence: 2,
    actionTime: actionTime(2),
    pendingEvents: [
      event(1, 'INITIAL', 'TASK_DISPLAYED', { displayOrdinal: 1, evidenceLoadMs: 1, assetsFailed: 0 }),
      event(2, 'INITIAL', 'ANSWER_SELECTED', { previousOptionId: null, optionId }),
    ],
  });
  const { challenge } = ChallengeRes.parse(await post('/tasks/current/challenge', { attemptId }));
  const res = await send(api, 'POST', '/events/batch', uid, {
    batchId: randomUUID(),
    sequenceEpochId: EPOCH,
    lastAllocatedSequence: 3,
    events: [event(3, 'RECONSIDERATION', 'CHALLENGE_DISPLAYED', { assignmentId: challenge.assignmentId, displayOrdinal: 1 })],
  });
  expect(res.status).toBe(200);
  await post('/session/exit', { baseVersion: (await viewOf()).stateVersion, actionTime: actionTime(3), pendingEvents: [] });
  if (decision !== 'PENDING') {
    await post('/debrief/acknowledge', { baseVersion: (await viewOf()).stateVersion, debriefVersion: fixture.config.versions.debrief });
    const acknowledgements = decision === 'ACCEPTED' ? Object.fromEntries(fixture.texts.formB.statements.map((s) => [s.id, true])) : {};
    await post('/consent/final', {
      baseVersion: (await viewOf()).stateVersion,
      consentVersion: fixture.texts.formB.version,
      decision,
      acknowledgements,
    });
  }
  return { uid, sessionId: created.session.sessionId, attemptId, code: created.participantCode, assignmentId: challenge.assignmentId };
}

export type Participant = Awaited<ReturnType<typeof participant>>;

/** Removes what the harness cannot find any more once a session or its identity is deleted. */
export async function removeLeftovers(studyId: string, people: Participant[], codeHmacOf: (code: string) => string) {
  const { db, identityDb } = studyFirestore();
  for (const { uid, sessionId, code } of people) {
    await participantCodes.ref(identityDb, codeHmacOf(code)).delete();
    await consentRecords.ref(identityDb, sessionId, 'A').delete();
    await consentRecords.ref(identityDb, sessionId, 'B').delete();
    await sessionIdentities.ref(identityDb, uid, studyId).delete();
    await tombstones.ref(db, sessionId).delete();
  }
  await studyCounters.ref(db, studyId).delete();
  const requests = await identityDb.collection('withdrawalRequests').get();
  const hmacs = new Set(people.map((p) => codeHmacOf(p.code)));
  for (const doc of requests.docs) if (hmacs.has(doc.get('codeHmac'))) await withdrawalRequests.ref(identityDb, doc.id).delete();
  for (const doc of (await identityDb.collection('studyAudit').where('studyId', '==', studyId).get()).docs) await doc.ref.delete();
}
