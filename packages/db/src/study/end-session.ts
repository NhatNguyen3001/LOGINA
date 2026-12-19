import type { ServerEvent } from '@logina/contracts/study/internal';
import { endSession } from '@logina/domain/study';
import type { Firestore } from 'firebase-admin/firestore';
import { allocations, attempts, evaluations, serverEvents, sessions } from './repos/study.js';
import type { StoredSession } from './schemas.js';
import { runStudyTx, type StudyTx } from './tx.js';

/** The writes every transition shares, and the end of a session: used by the study API and the sweeper. */

export type NewEvent = Pick<ServerEvent, 'eventId' | 'eventType'> &
  Partial<Pick<ServerEvent, 'attemptId' | 'attemptPhase' | 'attemptOutcome' | 'assignmentId' | 'commitId' | 'clientActionTime' | 'endReason'>>;

/** One transition: the session fields it changes, the server events it records and its other writes. */
export interface Change {
  patch: Partial<StoredSession>;
  events: NewEvent[];
  writes: Array<(tx: StudyTx) => void>;
}

/** Writes a transition. `stateVersion` rises once; `serverSequence` once per event. */
export function applyChange(tx: StudyTx, db: Firestore, session: StoredSession, change: Change, now: Date): StoredSession {
  const sid = session.sessionId;
  const stateVersion = session.stateVersion + 1;
  const serverSequence = session.serverSequence + change.events.length;
  const patch = { ...change.patch, stateVersion, serverSequence };
  const next: StoredSession = { ...session, ...patch };
  for (const write of change.writes) write(tx);
  change.events.forEach((event, i) => {
    serverEvents.create(tx, db, [sid, event.eventId], {
      attemptId: null,
      attemptPhase: null,
      attemptOutcome: null,
      assignmentId: null,
      commitId: null,
      clientActionTime: null,
      endReason: null,
      ...event,
      sessionId: sid,
      serverSequence: session.serverSequence + 1 + i,
      stateVersion,
      status: next.status,
      stage: next.stage,
      committedAt: now.toISOString(),
    });
  });
  sessions.update(tx, db, [sid], patch);
  return next;
}

/** T13. Reads every attempt and evaluation, so call it before the transaction's first write. */
export async function readEnd(
  tx: StudyTx,
  db: Firestore,
  session: StoredSession,
  reason: 'EXITED' | 'EXPIRED',
  now: Date,
  eventId: string,
): Promise<Change> {
  const sid = session.sessionId;
  const ids = (await allocations.get(db, [sid], tx))?.attempts.map((a) => a.attemptId) ?? [];
  const open = await Promise.all(ids.map((id) => attempts.get(db, [sid, id], tx)));
  const pending = await Promise.all(ids.map((id) => evaluations.get(db, [sid, id], tx)));
  const end = endSession(
    session,
    open.filter((a) => a !== null),
    pending.filter((e) => e !== null),
    reason,
    now,
  );
  return {
    patch: end.session,
    events: [{ eventId, eventType: 'SESSION_ENDED', endReason: reason }],
    writes: [
      ...end.attempts.map(({ attemptId, patch }) => (t: StudyTx) => attempts.update(t, db, [sid, attemptId], patch)),
      ...end.evaluations.map(({ attemptId, patch }) => (t: StudyTx) => evaluations.update(t, db, [sid, attemptId], patch)),
    ],
  };
}

/** The sweeper's and the reads' transaction: ends an overdue session, whatever else happened meanwhile. */
export function expireSession(db: Firestore, sessionId: string, now: Date, eventId: string): Promise<{ session: StoredSession | null; ended: boolean }> {
  return runStudyTx(db, async (tx) => {
    const session = await sessions.get(db, [sessionId], tx);
    // A blocked session belongs to its withdrawal.
    if (!session || session.status === 'ENDED' || session.dataUseGate === 'BLOCKED' || session.expiresAt === null || now.getTime() < Date.parse(session.expiresAt)) {
      return { session, ended: false };
    }
    const end = await readEnd(tx, db, session, 'EXPIRED', now, eventId);
    return { session: applyChange(tx, db, session, end, now), ended: true };
  });
}
