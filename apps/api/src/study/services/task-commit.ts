import type { ClientActionTime, CommitReq, EventAck, SessionView, SkipReq } from '@logina/contracts/study';
import type { z } from 'zod';
import type { Allocation, QuestionContent, ServerEvent, StudyBundle } from '@logina/contracts/study/internal';
import { newId } from '@logina/db';
import { allocations, attempts, type StoredAttempt, type StoredSession, type StudyTx } from '@logina/db/study';
import { canonicalHash } from '@logina/domain';
import { endSession, type GuardFailure, type ROUTE_GUARDS } from '@logina/domain/study';
import type { Firestore } from 'firebase-admin/firestore';
import { StudyError } from '../errors.js';
import { namedBy } from '../events/ingest.js';
import { planEvents, readNamed, type NamedEvents } from '../events/store.js';
import { consumeRate } from '../middleware/rate-limit.js';
import { requireSession, runTransition, type Change } from '../run-transition.js';
import { ownIdentity, viewOf, type SessionDeps } from './session.js';

/** The commit bodies with their events unchecked, so a bad event never fails the commit. */
export type CommitBody = Omit<CommitReq, 'pendingEvents'> & { pendingEvents: unknown[] };
export type SkipBody = Omit<z.infer<typeof SkipReq>, 'pendingEvents'> & { pendingEvents: unknown[] };

export interface CommitInput<Body> {
  uid: string;
  idempotencyKey: string;
  body: Body;
}

export interface CommitResult {
  session: SessionView;
  eventAck: EventAck;
  replay: boolean;
}

/** What any request that moves the session and may carry events has in its body. */
export interface EventRequest {
  baseVersion: number;
  attemptId?: string;
  actionTime: ClientActionTime | null;
  /** Absent for resume, which carries none and does not count against the event rate limit. */
  pendingEvents?: unknown[];
}

export interface SessionContext {
  db: Firestore;
  content: StudyBundle;
  session: StoredSession;
  now: Date;
  /** Made before the transaction, so a Firestore retry writes the same documents. */
  ids: { event: string; secondEvent: string; commit: string; assignment: string };
}

export interface TaskContext extends SessionContext {
  allocation: Allocation;
  attempt: StoredAttempt;
  question: QuestionContent;
}

/** T12: the next attempt opens, or the session ends COMPLETED after the last one (T13). */
export function advance({ db, session, allocation, attempt, now, ids }: TaskContext): Change {
  const next = allocation.attempts.find((plan) => plan.index === attempt.index + 1);
  if (!next) {
    const events: Change['events'] = [{ eventId: ids.secondEvent, eventType: 'SESSION_ENDED', endReason: 'COMPLETED' }];
    return { patch: endSession(session, [], [], 'COMPLETED', now).session, events, writes: [] };
  }
  return {
    patch: { currentAttemptId: next.attemptId, currentPhase: 'INITIAL_ANSWERING' },
    events: [],
    writes: [
      (tx) => attempts.update(tx, db, [session.sessionId, next.attemptId], { phase: 'INITIAL_ANSWERING', openedAt: now.toISOString() }),
    ],
  };
}

export const eventOn = (ctx: TaskContext, event: Pick<ServerEvent, 'eventType'> & Partial<ServerEvent>): Change['events'][number] => ({
  eventId: ctx.ids.event,
  attemptId: ctx.attempt.attemptId,
  clientActionTime: null,
  ...event,
});

export interface TransitionOptions<Extra> {
  /** Extra reads, before any write. */
  load: (tx: StudyTx, ctx: Omit<SessionContext, 'session'> & { session: StoredSession }) => Promise<Extra>;
  check?: (content: StudyBundle, extra: Extra) => GuardFailure | null;
  change: (ctx: SessionContext, extra: Extra) => Change;
}

/** A transition together with the events its request carries. */
export async function eventTransition<Extra>(
  deps: SessionDeps,
  route: keyof typeof ROUTE_GUARDS,
  input: CommitInput<EventRequest>,
  options: TransitionOptions<Extra>,
): Promise<CommitResult> {
  const { db, env } = deps;
  const { body } = input;
  const pendingEvents = body.pendingEvents ?? [];
  const { sessionId } = await ownIdentity(deps, input.uid);
  const { studyId, studyVersion } = await requireSession(db, sessionId);
  const content = await deps.content.getVersion(studyId, studyVersion);
  const now = deps.now();
  if (body.pendingEvents) {
    await consumeRate(db, 'STUDY_EVENTS', { perUid: env.STUDY_RATE_EVENTS }, { studyId: env.STUDY_ID, uid: input.uid, now });
  }
  const ids = { event: newId('ssv'), secondEvent: newId('ssv'), commit: newId('sco'), assignment: newId('sca') };

  let ack: EventAck = { acceptedIds: [], duplicateIds: [], rejected: [] };
  let named: NamedEvents = { attempts: new Map(), existing: new Map() };
  const result = await runTransition(db, {
    route,
    sessionId,
    idempotencyKey: input.idempotencyKey,
    requestHash: canonicalHash({ route, body }),
    attemptId: body.attemptId ?? null,
    baseVersion: body.baseVersion,
    now,
    operationTtlDays: env.STUDY_OPERATION_TTL_DAYS,
    load: async (tx, session) => {
      const extra = await options.load(tx, { db, content, session, now, ids });
      named = await readNamed(tx, db, sessionId, pendingEvents);
      return extra;
    },
    check: (_, extra) => options.check?.(content, extra) ?? null,
    apply: (session, extra) => {
      const change = options.change({ db, content, session, now, ids }, extra);
      const events = planEvents({ env, db, before: session, session, raw: pendingEvents, named, reported: body.actionTime, now, via: 'COMMIT' });
      ack = events.ack;
      return {
        patch: { ...change.patch, events: events.sessionEvents },
        events: change.events,
        writes: [...change.writes, ...events.writes],
      };
    },
  });

  if (result.replay) {
    // Only what is stored is acknowledged; the outbox sends anything else again by batch.
    const duplicateIds = namedBy(pendingEvents).eventIds.filter((id) => named.existing.has(id));
    ack = { acceptedIds: [], duplicateIds, rejected: [] };
  }
  return { session: await viewOf(deps, result.session), eventAck: ack, replay: result.replay };
}

/** The frame of the requests about one attempt: lock, submit, skip and evaluation submit. */
export function commitTask(
  deps: SessionDeps,
  route: 'lock' | 'submit' | 'skip' | 'submitEvaluation',
  input: CommitInput<EventRequest & { attemptId: string }>,
  options: { allowed?: (content: StudyBundle) => boolean; change: (ctx: TaskContext) => Change },
): Promise<CommitResult> {
  const { attemptId } = input.body;
  return eventTransition(deps, route, input, {
    load: async (tx, { db, session }) => ({
      attempt: await attempts.get(db, [session.sessionId, attemptId], tx),
      allocation: await allocations.get(db, [session.sessionId], tx),
    }),
    check: (content) => (options.allowed && !options.allowed(content) ? { code: 'INVALID_PHASE' } : null),
    change: (ctx, { attempt, allocation }) => {
      const question = ctx.content.questions.find((q) => q.questionId === attempt?.questionId);
      if (!attempt || !allocation || !question) throw new StudyError('INTERNAL', 'Something went wrong. Please try again.');
      return options.change({ ...ctx, allocation, attempt, question });
    },
  });
}
