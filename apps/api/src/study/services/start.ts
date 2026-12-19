import type { SessionView } from '@logina/contracts/study';
import { newId } from '@logina/db';
import { allocations, attempts, type StoredAttempt } from '@logina/db/study';
import { allocate, startSession } from '@logina/domain/study';
import { requireSession, runTransition } from '../run-transition.js';
import { readCollectionOpen } from './collection.js';
import { ownIdentity, viewOf, type SessionDeps } from './session.js';

export interface StartInput {
  uid: string;
  idempotencyKey: string;
  requestHash: string;
  baseVersion: number;
}

/** T2: randomise once, store the outcome and open the first question. */
export async function start(deps: SessionDeps, input: StartInput): Promise<{ session: SessionView; replay: boolean }> {
  const { db, env, rng } = deps;
  const { sessionId } = await ownIdentity(deps, input.uid);
  const session = await requireSession(db, sessionId);
  const { config, questions } = await deps.content.getVersion(session.studyId, session.studyVersion);
  const open = await readCollectionOpen(env, db, session.isSynthetic);

  // Randomness and IDs come before the transaction, so a Firestore retry writes the same allocation.
  const now = deps.now();
  const attemptIds = Array.from({ length: config.questionCount }, () => newId('sat'));
  const allocation = allocate(config, questions, rng, { sessionId, attemptIds, now: now.toISOString() });
  const eventId = newId('ssv');
  const typeOf = new Map(questions.map((q) => [q.questionId, q.type]));
  const first = allocation.attempts[0]!.attemptId;

  const planned: StoredAttempt[] = allocation.attempts.map((plan, i) => ({
    attemptId: plan.attemptId,
    index: plan.index,
    questionId: plan.questionId,
    questionVersion: plan.questionVersion,
    type: typeOf.get(plan.questionId)!,
    conditionReservation: plan.conditionReservation,
    phase: i === 0 ? 'INITIAL_ANSWERING' : 'NOT_STARTED',
    outcome: null,
    assignmentId: null,
    initialScore: null,
    finalScore: null,
    flags: [],
    eventCount: 0,
    openedAt: i === 0 ? now.toISOString() : null,
    lockedAt: null,
    deliveredAt: null,
    submittedAt: null,
    closedAt: null,
    skippedInPhase: null,
  }));

  const result = await runTransition(db, {
    route: 'start',
    ...input,
    sessionId,
    now,
    operationTtlDays: env.STUDY_OPERATION_TTL_DAYS,
    load: async () => null,
    check: () => (open ? null : { code: 'COLLECTION_CLOSED' }),
    apply: () => ({
      patch: startSession(first, now, config.sessionTtlSeconds),
      events: [{ eventId, eventType: 'SESSION_STARTED' }],
      writes: [
        (tx) => allocations.create(tx, db, [sessionId], allocation),
        ...planned.map((attempt) => (tx: Parameters<typeof attempts.create>[0]) => attempts.create(tx, db, [sessionId, attempt.attemptId], attempt)),
      ],
    }),
  });
  return { session: await viewOf(deps, result.session), replay: result.replay };
}
