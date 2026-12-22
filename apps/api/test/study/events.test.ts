import { randomUUID } from 'node:crypto';
import { EventAck, SessionRes } from '@logina/contracts/study';
import { attempts, paths, runStudyTx, sessions, WRITE_BUDGET } from '@logina/db/study';
import { studyFirestore } from '@logina/test-utils';
import { beforeAll, describe, expect, it } from 'vitest';
import { ingestEvents, MAX_EPOCHS, raisedMarks } from '../../src/study/events/ingest.js';
import { NOW, studyHarness } from './helpers.js';

const harness = studyHarness();
const { makeApp, newSession, send, get } = harness;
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
const SEGMENT = randomUUID();

/** A participant on their first question. */
const started = async (api: App) => {
  const { uid, session } = await newSession(api);
  const res = await send(api, 'POST', '/session/start', uid, { baseVersion: 1, codeSavedConfirmed: true }, { 'Idempotency-Key': randomUUID() });
  const view = SessionRes.parse(await res.json()).session;
  return { uid, sessionId: session.sessionId, attemptId: view.currentAttemptId! };
};

const event = (attemptId: string | null, sequenceNumber: number, changes: Record<string, unknown> = {}) => ({
  eventId: randomUUID(),
  schemaVersion: '0.2',
  attemptId,
  phase: 'INITIAL',
  sequenceEpochId: EPOCH,
  sequenceNumber,
  clockSegmentId: SEGMENT,
  clientTimestamp: NOW.toISOString(),
  elapsedMs: 1000 + sequenceNumber,
  eventType: 'CONFIDENCE_SELECTED',
  payload: { previousValue: null, value: 2 },
  ...changes,
});

const batch = (events: unknown[], lastAllocatedSequence = events.length) => ({
  batchId: randomUUID(),
  sequenceEpochId: EPOCH,
  lastAllocatedSequence,
  events,
});

const post = (api: App, uid: string, body: unknown) => send(api, 'POST', '/events/batch', uid, body);
const ack = async (res: Promise<Response> | Response) => {
  const response = await res;
  expect(response.status).toBe(200);
  return EventAck.parse(await response.json());
};
const codesOf = (result: EventAck) => result.rejected.map((r) => [r.eventId, r.code, r.retryable]);

const eventDocs = async (sessionId: string) =>
  (await studyFirestore().db.collection(`${paths.session(sessionId)}/clientEvents`).get()).docs.map((d) => d.data());
const sessionOf = async (sessionId: string) => (await sessions.get(studyFirestore().db, [sessionId]))!;
const attemptOf = async (sessionId: string, attemptId: string) => (await attempts.get(studyFirestore().db, [sessionId, attemptId]))!;

describe('POST /events/batch', () => {
  it('B-07.1 a valid batch is stored and acknowledged', async () => {
    const api = app();
    const { uid, sessionId, attemptId } = await started(api);
    const events = [
      event(attemptId, 1),
      event(attemptId, 2),
      event(null, 3, {
        phase: 'SESSION',
        eventType: 'TRACE_GAP_REPORTED',
        payload: { reason: 'QUEUE_OVERFLOW', lostSequenceEpochId: EPOCH, fromSequence: 1, toSequence: 1, droppedCount: 1 },
      }),
    ];
    const result = await ack(post(api, uid, batch(events, 7)));
    expect(result).toEqual({ acceptedIds: events.map((e) => e.eventId), duplicateIds: [], rejected: [] });

    const stored = (await eventDocs(sessionId)).sort((a, b) => a.sequenceNumber - b.sequenceNumber);
    expect(stored).toHaveLength(3);
    expect(stored[0]).toMatchObject({ eventId: events[0]!.eventId, via: 'BATCH', late: false, payload: { value: 2 } });
    expect(stored[0]!.contentHash).toMatch(/^[0-9a-f]{64}$/);
    const session = await sessionOf(sessionId);
    expect(session.events).toEqual({ total: 3, rejectedCap: 0, lastAllocatedSequence: { [EPOCH]: 7 } });
    // Events never change state.
    expect([session.stateVersion, session.serverSequence]).toEqual([2, 2]);
    expect((await attemptOf(sessionId, attemptId)).eventCount).toBe(2);

    await ack(post(api, uid, batch([event(attemptId, 4)], 4)));
    expect((await sessionOf(sessionId)).events).toEqual({ total: 4, rejectedCap: 0, lastAllocatedSequence: { [EPOCH]: 7 } });
  });

  it('B-07.2 one malformed event is rejected EVENT_INVALID and the others are stored', async () => {
    const api = app();
    const { uid, sessionId, attemptId } = await started(api);
    const wrongPayload = event(attemptId, 2, { payload: { value: 'two' } });
    const extraField = event(attemptId, 3, { text: 'typed words' });
    const events = [event(attemptId, 1), wrongPayload, extraField, { nonsense: true }, event(attemptId, 4)];
    const result = await ack(post(api, uid, batch(events)));
    expect(result.acceptedIds).toHaveLength(2);
    expect(codesOf(result)).toEqual([
      [wrongPayload.eventId, 'EVENT_INVALID', false],
      [extraField.eventId, 'EVENT_INVALID', false],
      ['', 'EVENT_INVALID', false],
    ]);
    expect(await eventDocs(sessionId)).toHaveLength(2);
  });

  it('B-07.2 a batch outside the envelope is refused as a whole', async () => {
    const api = app();
    const { uid, sessionId, attemptId } = await started(api);
    for (const body of [
      batch(Array.from({ length: 101 }, (_, i) => event(attemptId, i + 1))),
      batch([], 0),
      { ...batch([event(attemptId, 1)]), extra: true },
    ]) {
      const res = await post(api, uid, body);
      expect([res.status, ((await res.json()) as { code: string }).code]).toEqual([400, 'VALIDATION_FAILED']);
    }
    expect(await eventDocs(sessionId)).toHaveLength(0);
  });

  it('B-07.3 the same event twice is a duplicate; same id with other content is EVENT_ID_CONFLICT', async () => {
    const api = app();
    const { uid, sessionId, attemptId } = await started(api);
    const first = event(attemptId, 1);
    const changed = { ...first, payload: { previousValue: null, value: 3 } };
    const sameBatch = await ack(post(api, uid, batch([first, first, changed])));
    expect(sameBatch).toMatchObject({ acceptedIds: [first.eventId], duplicateIds: [first.eventId] });
    expect(codesOf(sameBatch)).toEqual([[first.eventId, 'EVENT_ID_CONFLICT', false]]);

    const later = await ack(post(api, uid, batch([first, changed])));
    expect(later).toMatchObject({ acceptedIds: [], duplicateIds: [first.eventId] });
    expect(codesOf(later)).toEqual([[first.eventId, 'EVENT_ID_CONFLICT', false]]);
    expect((await eventDocs(sessionId)).map((e) => e.payload.value)).toEqual([2]);
    expect((await sessionOf(sessionId)).events.total).toBe(1);
  });

  it('B-07.4 an event for another session\'s attempt is EVENT_INVALID', async () => {
    const api = app();
    const mine = await started(api);
    const theirs = await started(api);
    const foreign = event(theirs.attemptId, 1);
    const result = await ack(post(api, mine.uid, batch([foreign])));
    expect(codesOf(result)).toEqual([[foreign.eventId, 'EVENT_INVALID', false]]);
    expect(await eventDocs(mine.sessionId)).toHaveLength(0);
    expect(await eventDocs(theirs.sessionId)).toHaveLength(0);
  });

  it('B-07.5 a RECONSIDERATION event for an undelivered attempt is EVENT_PHASE_MISMATCH', async () => {
    const api = app();
    const { uid, sessionId, attemptId } = await started(api);
    const { db } = studyFirestore();
    const unopened = (await db.collection(`${paths.session(sessionId)}/attempts`).get()).docs.find((d) => d.data().openedAt === null)!.id;
    const events = [
      event(attemptId, 1, { phase: 'RECONSIDERATION' }),
      event(attemptId, 2, { phase: 'EVALUATION' }),
      event(unopened, 3),
      event(null, 4),
      event(attemptId, 5, { phase: 'SESSION' }),
    ];
    const result = await ack(post(api, uid, batch(events)));
    expect(codesOf(result)).toEqual(events.map((e) => [e.eventId, 'EVENT_PHASE_MISMATCH', false]));

    await attempts.ref(db, sessionId, attemptId).update({ deliveredAt: NOW });
    const delivered = await ack(post(api, uid, batch([event(attemptId, 6, { phase: 'RECONSIDERATION' })], 6)));
    expect(delivered.acceptedIds).toHaveLength(1);
    await attempts.ref(db, sessionId, attemptId).update({ submittedAt: NOW });
    const evaluated = await ack(post(api, uid, batch([event(attemptId, 7, { phase: 'EVALUATION' })], 7)));
    expect(evaluated.acceptedIds).toHaveLength(1);
  });

  it('B-07.6 events over the per-attempt cap are EVENT_CAP_REACHED and counted', async () => {
    const api = app({ STUDY_EVENTS_PER_ATTEMPT_MAX: '3', STUDY_EVENTS_PER_SESSION_MAX: '4' });
    const { uid, sessionId, attemptId } = await started(api);
    await ack(post(api, uid, batch([event(attemptId, 1), event(attemptId, 2)])));
    const events = [event(attemptId, 3), event(attemptId, 4)];
    const result = await ack(post(api, uid, batch(events, 4)));
    expect(result.acceptedIds).toEqual([events[0]!.eventId]);
    expect(codesOf(result)).toEqual([[events[1]!.eventId, 'EVENT_CAP_REACHED', false]]);

    const trace = () =>
      event(null, 5, {
        phase: 'SESSION',
        eventType: 'TRACE_GAP_REPORTED',
        payload: { reason: 'PERMANENT_REJECT', lostSequenceEpochId: EPOCH, fromSequence: 4, toSequence: 4, droppedCount: 1 },
      });
    const session = await ack(post(api, uid, batch([trace(), trace()], 6)));
    expect(session.acceptedIds).toHaveLength(1);
    expect(session.rejected.map((r) => r.code)).toEqual(['EVENT_CAP_REACHED']);
    expect((await sessionOf(sessionId)).events).toMatchObject({ total: 4, rejectedCap: 2 });
    expect((await attemptOf(sessionId, attemptId)).eventCount).toBe(3);
  });

  it('B-07.7 after the end: tail events up to lastAllocatedSequence within the window are accepted and marked late; later ones are EVENT_TOO_LATE', async () => {
    at(0);
    const api = app();
    const { uid, sessionId, attemptId } = await started(api);
    await ack(post(api, uid, batch([event(attemptId, 1)], 5)));

    at(10_801);
    // This request ends the session, and its own high-water mark still counts: nothing had ended it before.
    const tail = [event(attemptId, 2), event(attemptId, 6), event(attemptId, 7)];
    const result = await ack(post(api, uid, batch(tail, 6)));
    expect(result.acceptedIds).toEqual(tail.slice(0, 2).map((e) => e.eventId));
    expect(codesOf(result)).toEqual([[tail[2]!.eventId, 'EVENT_TOO_LATE', false]]);
    expect(await sessionOf(sessionId)).toMatchObject({ status: 'ENDED', endReason: 'EXPIRED', stateVersion: 3 });
    expect((await eventDocs(sessionId)).map((e) => e.late).sort()).toEqual([false, true, true]);
    expect((await attemptOf(sessionId, attemptId)).eventCount).toBe(3);

    // Once ended, a batch cannot raise the mark for itself, and another epoch has none.
    const raised = [event(attemptId, 7), event(attemptId, 1, { sequenceEpochId: randomUUID() })];
    expect((await ack(post(api, uid, batch(raised, 99)))).rejected.map((r) => r.code)).toEqual(['EVENT_TOO_LATE', 'EVENT_TOO_LATE']);
    // What it reports is kept beside the mark, so the export sees that the tail is missing.
    expect((await sessionOf(sessionId)).events).toMatchObject({ lastAllocatedSequence: { [EPOCH]: 6 }, reportedAfterEnd: { [EPOCH]: 99 } });

    at(10_801 + 3600);
    expect((await ack(post(api, uid, batch([event(attemptId, 3)])))).acceptedIds).toHaveLength(1);
    at(10_801 + 3601);
    expect((await ack(post(api, uid, batch([event(attemptId, 4)])))).rejected.map((r) => r.code)).toEqual(['EVENT_TOO_LATE']);
    expect((await get(api, '/session', uid)).status).toBe(200);
    at(0);
  });

  it('B-07.8 a blocked session answers 403 and stores nothing', async () => {
    const api = app();
    const { uid, sessionId, attemptId } = await started(api);
    await sessions.ref(studyFirestore().db, sessionId).update({ dataUseGate: 'BLOCKED' });
    const res = await post(api, uid, batch([event(attemptId, 1)]));
    expect([res.status, ((await res.json()) as { code: string }).code]).toEqual([403, 'SESSION_BLOCKED']);
    expect(await eventDocs(sessionId)).toHaveLength(0);
    expect((await sessionOf(sessionId)).events.total).toBe(0);
  });

  it('B-07.8 a uid without a session answers 404, and the event rate limit answers 429', async () => {
    const api = app({ STUDY_RATE_EVENTS: '2' });
    const stranger = await post(api, harness.newUid(), batch([event(null, 1)]));
    expect([stranger.status, ((await stranger.json()) as { code: string }).code]).toEqual([404, 'SESSION_NOT_FOUND']);
    const { uid, attemptId } = await started(api);
    for (let i = 1; i <= 2; i++) await ack(post(api, uid, batch([event(attemptId, i)])));
    const third = await post(api, uid, batch([event(attemptId, 3)]));
    expect(third.status).toBe(429);
    expect(await third.json()).toMatchObject({ code: 'RATE_LIMITED', action: 'STUDY_EVENTS', retryAfterSeconds: 60 });
  });

  it('B-07.9 100 events plus the commit fit in one transaction', async () => {
    const api = app();
    const { uid, sessionId, attemptId } = await started(api);
    const events = Array.from({ length: 100 }, (_, i) => event(attemptId, i + 1));
    expect((await ack(post(api, uid, batch(events)))).acceptedIds).toHaveLength(100);
    expect(await eventDocs(sessionId)).toHaveLength(100);

    // The same hundred as a commit would carry them: its own writes go in the same transaction.
    const { db } = studyFirestore();
    const session = await sessionOf(sessionId);
    const attempt = await attemptOf(sessionId, attemptId);
    const fresh = Array.from({ length: 100 }, (_, i) => event(attemptId, 200 + i));
    const ingested = ingestEvents(fresh, {
      session,
      attempts: new Map([[attemptId, attempt]]),
      existing: new Map(),
      now: NOW,
      via: 'COMMIT',
      limits: { perAttempt: 500, perSession: 10_000, lateWindowSeconds: 3600 },
    });
    expect(ingested.writes).toHaveLength(100);
    const written = await runStudyTx(db, async (tx) => {
      for (const write of ingested.writes) write(tx, db);
      // DATABASE-SCHEMA section 4: lock writes about ten documents of its own.
      for (let i = 0; i < 10; i++) tx.set(db.doc(`${paths.session(sessionId)}/budgetProbe/${i}`), { i });
      return tx.writeCount;
    });
    expect(written).toBe(110);
    expect(written).toBeLessThan(WRITE_BUDGET);
  }, 60_000);
});

describe('reported marks', () => {
  it('B-07.6 a session keeps a bounded number of epochs', () => {
    const marks = Object.fromEntries(Array.from({ length: MAX_EPOCHS }, (_, i) => [`epoch-${i}`, 1]));
    const session = { status: 'ACTIVE', events: { lastAllocatedSequence: marks } } as unknown as Parameters<typeof raisedMarks>[0];
    expect(Object.keys(raisedMarks(session, 'one-more', 5).lastAllocatedSequence)).toHaveLength(MAX_EPOCHS);
    expect(raisedMarks(session, 'epoch-0', 5).lastAllocatedSequence['epoch-0']).toBe(5);
  });
});
