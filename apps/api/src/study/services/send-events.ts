import type { EventAck, EventBatchReq } from '@logina/contracts/study';
import { attempts, clientEvents, sessions, type StoredAttempt } from '@logina/db/study';
import { ingestEvents, namedBy, raisedMarks } from '../events/ingest.js';
import { consumeRate } from '../middleware/rate-limit.js';
import { applyChange, inSessionTx } from '../run-transition.js';
import { ownIdentity, type SessionDeps } from './session.js';

/** The batch envelope; each event is checked on its own. */
export type EventBatch = Omit<EventBatchReq, 'events'> & { events: unknown[] };

/** Stores what it can. No state version change and no idempotency record: event IDs make it safe to repeat. */
export async function sendEvents(deps: SessionDeps, uid: string, batch: EventBatch): Promise<EventAck> {
  const { db, env } = deps;
  const { sessionId } = await ownIdentity(deps, uid);
  const now = deps.now();
  await consumeRate(db, 'STUDY_EVENTS', { perUid: env.STUDY_RATE_EVENTS }, { studyId: env.STUDY_ID, uid, now });
  const { eventIds, attemptIds } = namedBy(batch.events);

  return inSessionTx<EventAck>(db, sessionId, now, async (tx, session, expiry) => {
    if (session.dataUseGate === 'BLOCKED') return { refused: { code: 'SESSION_BLOCKED' } };
    const found = await Promise.all(attemptIds.map((id) => attempts.get(db, [sessionId, id], tx)));
    const byId = new Map(found.flatMap((a): Array<[string, StoredAttempt]> => (a ? [[a.attemptId, a]] : [])));
    const docs = await tx.getAll(...eventIds.map((id) => clientEvents.ref(db, sessionId, id)));
    const existing = new Map(docs.flatMap((d): Array<[string, string]> => (d.exists ? [[d.id, d.get('contentHash') as string]] : [])));
    // Taken before any expiry found here: until this request, nothing had ended the session.
    const lastAllocatedSequence = raisedMarks(session, batch.sequenceEpochId, batch.lastAllocatedSequence);

    const current = expiry ? applyChange(tx, db, session, expiry, now) : session;
    const events = { ...current.events, lastAllocatedSequence };
    const { writes, ack, counters } = ingestEvents(batch.events, {
      session: { ...current, events },
      attempts: byId,
      existing,
      now,
      via: 'BATCH',
      limits: {
        perAttempt: env.STUDY_EVENTS_PER_ATTEMPT_MAX,
        perSession: env.STUDY_EVENTS_PER_SESSION_MAX,
        lateWindowSeconds: env.STUDY_LATE_EVENT_WINDOW_S,
      },
    });
    for (const write of writes) write(tx, db);
    for (const [attemptId, added] of counters.perAttempt) {
      attempts.update(tx, db, [sessionId, attemptId], { eventCount: byId.get(attemptId)!.eventCount + added });
    }
    sessions.update(tx, db, [sessionId], {
      events: { ...events, total: events.total + counters.total, rejectedCap: events.rejectedCap + counters.rejectedCap },
    });
    return { value: ack };
  });
}
