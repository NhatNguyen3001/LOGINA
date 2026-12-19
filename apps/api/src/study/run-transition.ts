import type { StudyErrorCode } from '@logina/contracts/study/internal';
import { newId } from '@logina/db';
import {
  applyChange,
  expireSession,
  operations,
  readEnd,
  runStudyTx,
  sessions,
  type Change,
  type StoredSession,
  type StudyTx,
} from '@logina/db/study';
import { applyExpiry, checkGuards, ROUTE_GUARDS, type GuardFailure, type SessionState } from '@logina/domain/study';
import type { Firestore } from 'firebase-admin/firestore';
import { StudyError } from './errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export { applyChange, type Change };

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

/** T13 by expiry, or null. Call it before the transaction's first write. */
async function readExpiry(tx: StudyTx, db: Firestore, session: StoredSession, now: Date, eventId: string): Promise<Change | null> {
  return applyExpiry(toSessionState(session), now) ? readEnd(tx, db, session, 'EXPIRED', now, eventId) : null;
}

export async function requireSession(db: Firestore, sessionId: string, tx?: StudyTx): Promise<StoredSession> {
  const session = await sessions.get(db, [sessionId], tx);
  if (!session) throw new StudyError('SESSION_NOT_FOUND', 'No session.');
  return session;
}

/** Reads apply expiry too, so what they return is current (APP-FLOW section 3). */
export async function expireIfDue(db: Firestore, session: StoredSession, now: Date): Promise<StoredSession> {
  if (!applyExpiry(toSessionState(session), now)) return session;
  return (await expireSession(db, session.sessionId, now, newId('ssv'))).session ?? session;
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
    // A route that accepts ENDED passes on an overdue session: commit its end and let the client read it first.
    if (expiry) return { refused: { code: 'VERSION_CONFLICT', currentStateVersion: session.stateVersion + 1 } };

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
