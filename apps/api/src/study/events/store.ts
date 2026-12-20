import type { EventAck } from '@logina/contracts/study';
import { attempts, clientEvents, type StoredAttempt, type StoredSession, type StudyTx } from '@logina/db/study';
import type { Firestore } from 'firebase-admin/firestore';
import type { StudyEnv } from '../config.js';
import { ingestEvents, namedBy, raisedMarks } from './ingest.js';

export interface NamedEvents {
  attempts: Map<string, StoredAttempt>;
  /** `contentHash` of the named events already stored. */
  existing: Map<string, string>;
}

/** The reads a request's events need. Call it before the transaction's first write. */
export async function readNamed(tx: StudyTx, db: Firestore, sessionId: string, raw: readonly unknown[]): Promise<NamedEvents> {
  const { eventIds, attemptIds } = namedBy(raw);
  const found = await Promise.all(attemptIds.map((id) => attempts.get(db, [sessionId, id], tx)));
  const docs = await tx.getAll(...eventIds.map((id) => clientEvents.ref(db, sessionId, id)));
  return {
    attempts: new Map(found.flatMap((a): Array<[string, StoredAttempt]> => (a ? [[a.attemptId, a]] : []))),
    existing: new Map(docs.flatMap((d): Array<[string, string]> => (d.exists ? [[d.id, d.get('contentHash') as string]] : []))),
  };
}

export interface EventsInput {
  env: StudyEnv;
  db: Firestore;
  /** As read: its status says whether anything had ended the session before this request. */
  before: StoredSession;
  /** With any expiry this transaction applies. */
  session: StoredSession;
  raw: readonly unknown[];
  named: NamedEvents;
  /** Null only when the client has no clock yet (exit before Start). */
  reported: { sequenceEpochId: string; lastAllocatedSequence: number } | null;
  now: Date;
  via: 'BATCH' | 'COMMIT';
}

/** What storing a request's events writes: the documents, the attempt counts and the session's `events`. */
export function planEvents(input: EventsInput): {
  ack: EventAck;
  sessionEvents: StoredSession['events'];
  writes: Array<(tx: StudyTx) => void>;
} {
  const { env, db, session, named } = input;
  const lastAllocatedSequence = input.reported
    ? raisedMarks(input.before, input.reported.sequenceEpochId, input.reported.lastAllocatedSequence)
    : input.before.events.lastAllocatedSequence;
  const events = { ...session.events, lastAllocatedSequence };
  const { writes, ack, counters } = ingestEvents(input.raw, {
    session: { ...session, events },
    attempts: named.attempts,
    existing: named.existing,
    now: input.now,
    via: input.via,
    limits: {
      perAttempt: env.STUDY_EVENTS_PER_ATTEMPT_MAX,
      perSession: env.STUDY_EVENTS_PER_SESSION_MAX,
      lateWindowSeconds: env.STUDY_LATE_EVENT_WINDOW_S,
    },
  });
  return {
    ack,
    sessionEvents: { ...events, total: events.total + counters.total, rejectedCap: events.rejectedCap + counters.rejectedCap },
    writes: [
      ...writes.map((write) => (tx: StudyTx) => write(tx, db)),
      ...[...counters.perAttempt].map(([attemptId, added]) => (tx: StudyTx) => {
        attempts.update(tx, db, [session.sessionId, attemptId], { eventCount: named.attempts.get(attemptId)!.eventCount + added });
      }),
    ],
  };
}
