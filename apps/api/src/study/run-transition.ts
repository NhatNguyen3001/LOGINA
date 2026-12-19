import type { ServerEvent, StudyErrorCode } from '@logina/contracts/study/internal';
import { newId } from '@logina/db';
import {
  allocations,
  attempts,
  evaluations,
  operations,
  runStudyTx,
  serverEvents,
  sessions,
  type StoredSession,
  type StudyTx,
} from '@logina/db/study';
import { applyExpiry, checkGuards, endSession, ROUTE_GUARDS, type GuardFailure, type SessionState } from '@logina/domain/study';
import type { Firestore } from 'firebase-admin/firestore';
import { StudyError } from './errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export const toSessionState = (s: StoredSession): SessionState => ({
  status: s.status,
  stage: s.stage,
  access: s.dataUseGate,
  stateVersion: s.stateVersion,
  currentAttemptId: s.currentAttemptId,
  currentPhase: s.currentPhase,
  currentEvaluationAttemptId: s.currentEvaluationAttemptId,
  expiresAt: s.expiresAt,
});

type NewEvent = Pick<ServerEvent, 'eventId' | 'eventType'> &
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

/** T13 by expiry. Reads every attempt and evaluation, so call it before the transaction's first write. */
async function readExpiry(tx: StudyTx, db: Firestore, session: StoredSession, now: Date, eventId: string): Promise<Change | null> {
  const reason = applyExpiry(session, now);
  if (!reason) return null;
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

export async function requireSession(db: Firestore, sessionId: string, tx?: StudyTx): Promise<StoredSession> {
  const session = await sessions.get(db, [sessionId], tx);
  if (!session) throw new StudyError('SESSION_NOT_FOUND', 'No session.');
  return session;
}

/** Reads apply expiry too, so what they return is current (APP-FLOW section 3). */
export async function expireIfDue(db: Firestore, session: StoredSession, now: Date): Promise<StoredSession> {
  if (!applyExpiry(session, now)) return session;
  const eventId = newId('ssv');
  return runStudyTx(db, async (tx) => {
    const fresh = await requireSession(db, session.sessionId, tx);
    const end = await readExpiry(tx, db, fresh, now, eventId);
    return end ? applyChange(tx, db, fresh, end, now) : fresh;
  });
}

const MESSAGES: Partial<Record<StudyErrorCode, string>> = {
  SESSION_BLOCKED: 'This session is blocked.',
  SESSION_ENDED: 'The session has ended.',
  SESSION_PAUSED: 'The session is paused.',
  VERSION_CONFLICT: 'The session has changed.',
  COLLECTION_CLOSED: 'The study is not collecting.',
};

export const guardError = ({ code, currentStateVersion }: GuardFailure): StudyError =>
  new StudyError(code, MESSAGES[code] ?? 'Not possible at this point.', currentStateVersion === undefined ? {} : { currentStateVersion });

/**
 * Runs `attempt` in a transaction with the session and any expiry already read. A refusal is returned,
 * not thrown, so that an expiry found on the way is still committed; it is thrown after the commit.
 */
export async function inSessionTx<T>(
  db: Firestore,
  sessionId: string,
  now: Date,
  attempt: (tx: StudyTx, session: StoredSession, expiry: Change | null) => Promise<{ value: T } | { refused: GuardFailure }>,
): Promise<T> {
  const eventId = newId('ssv');
  const result = await runStudyTx(db, async (tx) => {
    const session = await requireSession(db, sessionId, tx);
    const expiry = await readExpiry(tx, db, session, now, eventId);
    const outcome = await attempt(tx, session, expiry);
    if ('refused' in outcome && expiry) applyChange(tx, db, session, expiry, now);
    return outcome;
  });
  if ('refused' in result) throw guardError(result.refused);
  return result.value;
}

export interface TransitionInput<Extra> {
  route: keyof typeof ROUTE_GUARDS;
  sessionId: string;
  idempotencyKey: string;
  requestHash: string;
  attemptId?: string | null;
  baseVersion?: number | null;
  now: Date;
  operationTtlDays: number;
  /** Extra reads, all before any write. */
  load: (tx: StudyTx, session: StoredSession) => Promise<Extra>;
  /** Refusals beyond the guard matrix, checked after it. */
  check?: (session: StoredSession, extra: Extra) => GuardFailure | null;
  /** Pure apart from building the writes. */
  apply: (session: StoredSession, extra: Extra) => Change;
}

export interface TransitionResult {
  replay: boolean;
  /** The session after the transaction. */
  session: StoredSession;
}

/** BUSINESS-LOGIC section 2: read, expiry, replay, guards, domain, write. */
export function runTransition<Extra>(db: Firestore, input: TransitionInput<Extra>): Promise<TransitionResult> {
  const { sessionId, idempotencyKey, requestHash, now } = input;
  return inSessionTx<TransitionResult>(db, sessionId, now, async (tx, session, expiry) => {
    const done = await operations.get(db, [sessionId, idempotencyKey], tx);
    const extra = await input.load(tx, session);

    if (done) {
      if (session.dataUseGate === 'BLOCKED') return { refused: { code: 'SESSION_BLOCKED' } };
      if (done.requestHash !== requestHash) throw new StudyError('IDEMPOTENCY_KEY_REUSED', 'This key was used for a different request.');
      const current = expiry ? applyChange(tx, db, session, expiry, now) : session;
      return { value: { replay: true, session: current } };
    }

    const current = expiry ? { ...session, ...expiry.patch } : session;
    const refused = checkGuards(toSessionState(current), ROUTE_GUARDS[input.route], input) ?? input.check?.(current, extra) ?? null;
    if (refused) return { refused };
    // An expired session is refused by every mutating route's guards, so only live ones get here.

    const next = applyChange(tx, db, session, input.apply(session, extra), now);
    operations.create(tx, db, [sessionId, idempotencyKey], {
      route: input.route,
      requestHash,
      stateVersionAfter: next.stateVersion,
      createdAt: now.toISOString(),
      expireAt: new Date(now.getTime() + input.operationTtlDays * DAY_MS).toISOString(),
    });
    return { value: { replay: false, session: next } };
  });
}
