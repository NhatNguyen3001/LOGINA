import { ClientEvent, ClientUuid, type EventAck, type RejectedEvent } from '@logina/contracts/study';
import { clientEvents, type StoredAttempt, type StoredSession, type StudyTx } from '@logina/db/study';
import { canonicalHash } from '@logina/domain';
import type { Firestore } from 'firebase-admin/firestore';

export interface IngestContext {
  /** Its `events.lastAllocatedSequence` already carries what this request reports (`raisedMarks`). */
  session: StoredSession;
  /** This session's attempts among those the events name. */
  attempts: ReadonlyMap<string, StoredAttempt>;
  /** `contentHash` of the events already stored, by event ID. */
  existing: ReadonlyMap<string, string>;
  now: Date;
  via: 'BATCH' | 'COMMIT';
  limits: { perAttempt: number; perSession: number; lateWindowSeconds: number };
}

export interface Ingested {
  writes: Array<(tx: StudyTx, db: Firestore) => void>;
  ack: EventAck;
  counters: { total: number; rejectedCap: number; perAttempt: Map<string, number> };
}

/** What the caller must read before ingesting: the stored events and the attempts these name. */
export function namedBy(raw: readonly unknown[]): { eventIds: string[]; attemptIds: string[] } {
  const parsed = raw.map((item) => ClientEvent.safeParse(item)).flatMap((r) => (r.success ? [r.data] : []));
  return {
    eventIds: [...new Set(parsed.map((e) => e.eventId))],
    attemptIds: [...new Set(parsed.flatMap((e) => (e.attemptId === null ? [] : [e.attemptId])))],
  };
}

/** A browser starts a new epoch only when it loses its storage, so a session never needs more than this. */
export const MAX_EPOCHS = 100;

function raise(marks: Record<string, number>, epochId: string, lastAllocated: number): Record<string, number> {
  const full = !Object.hasOwn(marks, epochId) && Object.keys(marks).length >= MAX_EPOCHS;
  return full ? marks : { ...marks, [epochId]: Math.max(marks[epochId] ?? 0, lastAllocated) };
}

/**
 * The high-water marks after a request reports one. An ended session's own marks stay what its end left,
 * because they decide which late events are accepted; what is reported afterwards is kept beside them.
 */
export function raisedMarks(
  { status, events }: Pick<StoredSession, 'status' | 'events'>,
  epochId: string,
  lastAllocated: number,
): Pick<StoredSession['events'], 'lastAllocatedSequence' | 'reportedAfterEnd'> {
  if (status === 'ENDED') {
    return { lastAllocatedSequence: events.lastAllocatedSequence, reportedAfterEnd: raise(events.reportedAfterEnd ?? {}, epochId, lastAllocated) };
  }
  return { lastAllocatedSequence: raise(events.lastAllocatedSequence, epochId, lastAllocated) };
}

/** Whether the event's phase can have happened to this attempt (CONTRACTS section 4). */
function phaseFits(event: ClientEvent, attempt: StoredAttempt | undefined): boolean {
  if (!attempt) return event.phase === 'SESSION';
  if (event.phase === 'INITIAL') return attempt.openedAt !== null;
  if (event.phase === 'RECONSIDERATION') return attempt.deliveredAt !== null;
  // An evaluation exists once a delivered attempt is submitted.
  if (event.phase === 'EVALUATION') return attempt.deliveredAt !== null && attempt.submittedAt !== null;
  return false;
}

/**
 * BUSINESS-LOGIC section 6 over state the caller has already read. A bad event is rejected alone:
 * it never fails the others or the commit that carries them.
 */
export function ingestEvents(raw: readonly unknown[], ctx: IngestContext): Ingested {
  const { session, limits, now } = ctx;
  const writes: Ingested['writes'] = [];
  const ack: EventAck = { acceptedIds: [], duplicateIds: [], rejected: [] };
  const counters: Ingested['counters'] = { total: 0, rejectedCap: 0, perAttempt: new Map() };
  const seen = new Map(ctx.existing);

  const ended = session.status === 'ENDED';
  const windowClosed = ended && session.endedAt !== null && now.getTime() > Date.parse(session.endedAt) + limits.lateWindowSeconds * 1000;
  const reject = (eventId: string, code: RejectedEvent['code']) => ack.rejected.push({ eventId, code, retryable: false });

  for (const item of raw) {
    const parsed = ClientEvent.safeParse(item);
    if (!parsed.success) {
      const id = ClientUuid.safeParse((item as { eventId?: unknown } | null)?.eventId);
      reject(id.success ? id.data : '', 'EVENT_INVALID');
      continue;
    }
    const event = parsed.data;
    const { eventId, attemptId } = event;
    const attempt = attemptId === null ? undefined : ctx.attempts.get(attemptId);
    if (attemptId !== null && !attempt) {
      reject(eventId, 'EVENT_INVALID');
      continue;
    }
    if (!phaseFits(event, attempt)) {
      reject(eventId, 'EVENT_PHASE_MISMATCH');
      continue;
    }
    const onAttempt = attempt ? attempt.eventCount + (counters.perAttempt.get(attempt.attemptId) ?? 0) : 0;
    if (onAttempt >= limits.perAttempt || session.events.total + counters.total >= limits.perSession) {
      counters.rejectedCap++;
      reject(eventId, 'EVENT_CAP_REACHED');
      continue;
    }
    const mark = session.events.lastAllocatedSequence[event.sequenceEpochId] ?? 0;
    if (ended && (windowClosed || event.sequenceNumber > mark)) {
      reject(eventId, 'EVENT_TOO_LATE');
      continue;
    }
    const contentHash = canonicalHash(event);
    const held = seen.get(eventId);
    if (held !== undefined) {
      if (held === contentHash) ack.duplicateIds.push(eventId);
      else reject(eventId, 'EVENT_ID_CONFLICT');
      continue;
    }
    seen.set(eventId, contentHash);
    ack.acceptedIds.push(eventId);
    counters.total++;
    if (attemptId !== null) counters.perAttempt.set(attemptId, (counters.perAttempt.get(attemptId) ?? 0) + 1);
    const stored = { ...event, receivedAt: now.toISOString(), via: ctx.via, contentHash, late: ended };
    writes.push((tx, db) => clientEvents.create(tx, db, [session.sessionId, eventId], stored));
  }
  return { writes, ack, counters };
}
