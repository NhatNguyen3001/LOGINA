import { assignments, attempts, commits, drafts } from '@logina/db/study';
import { canonicalHash } from '@logina/domain';
import { answerProblem, chooseChallenge, score } from '@logina/domain/study';
import { StudyError } from '../errors.js';
import type { Change } from '../run-transition.js';
import type { SessionDeps } from './session.js';
import { advance, commitTask, eventOn, type CommitBody, type CommitInput, type TaskContext } from './task-commit.js';

/** The checks, score and write-once commit that lock and submit share. */
export function commitAnswer(ctx: TaskContext, body: CommitBody, kind: 'INITIAL' | 'FINAL') {
  const { content, question, session, attempt, db, now, ids } = ctx;
  const { confidenceLevels, q5 } = content.config;
  const problem = answerProblem(question, body.answer, body.confidence, { confidenceLevels, q5MaxChars: q5.maxChars });
  if (problem) throw new StudyError('INVALID_ANSWER', problem);
  return {
    score: score(body.answer, question.answerKey),
    write: (tx: Parameters<typeof commits.create>[0]) =>
      commits.create(tx, db, [session.sessionId, attempt.attemptId, kind], {
        commitId: ids.commit,
        attemptId: attempt.attemptId,
        kind,
        answer: body.answer,
        answerHash: canonicalHash(body.answer),
        confidence: body.confidence,
        actionTime: body.actionTime,
        committedAt: now.toISOString(),
        stateVersionAfter: session.stateVersion + 1,
      }),
  };
}

/** T5. */
function lockChange(ctx: TaskContext, body: CommitBody): Change {
  const { db, content, session, attempt, question, now, ids } = ctx;
  const at = now.toISOString();
  const { score: initialScore, write } = commitAnswer(ctx, body, 'INITIAL');
  const choice = chooseChallenge(
    question,
    attempt.conditionReservation,
    { answer: body.answer, score: initialScore },
    content.challenges,
    content.config.allocation.unchallengedTypes,
  );
  const where = [session.sessionId, attempt.attemptId] as [string, string];
  const locked = { eventType: 'INITIAL_ANSWER_LOCKED' as const, commitId: ids.commit, clientActionTime: body.actionTime };

  if (choice.kind === 'ASSIGN') {
    const { challenge } = choice;
    return {
      patch: { currentPhase: 'CHALLENGE_PENDING' },
      events: [
        eventOn(ctx, { ...locked, attemptPhase: 'CHALLENGE_PENDING' }),
        eventOn(ctx, { eventId: ids.secondEvent, eventType: 'CHALLENGE_ASSIGNED', assignmentId: ids.assignment, attemptPhase: 'CHALLENGE_PENDING' }),
      ],
      writes: [
        write,
        (tx) =>
          assignments.create(tx, db, where, {
            assignmentId: ids.assignment,
            attemptId: attempt.attemptId,
            condition: challenge.condition,
            challengeId: challenge.challengeId,
            challengeVersion: challenge.version,
            allocationPolicyVersion: content.config.versions.allocationPolicy,
            assignedAt: at,
          }),
        // The final answer starts from the initial one; confidence is asked again.
        (tx) => drafts.create(tx, db, [...where, 'FINAL'], { answer: body.answer, confidence: null, draftSeq: 0, savedAt: at }),
        (tx) => attempts.update(tx, db, where, { initialScore, lockedAt: at, phase: 'CHALLENGE_PENDING', assignmentId: ids.assignment }),
      ],
    };
  }

  const next = advance(ctx);
  const flags = choice.kind === 'UNAVAILABLE' ? [...attempt.flags, 'CHALLENGE_UNAVAILABLE' as const] : attempt.flags;
  return {
    patch: { ...next.patch, completedCount: session.completedCount + 1 },
    events: [eventOn(ctx, { ...locked, attemptPhase: 'CLOSED', attemptOutcome: 'COMPLETED' }), ...next.events],
    writes: [
      write,
      (tx) => attempts.update(tx, db, where, { initialScore, lockedAt: at, phase: 'CLOSED', outcome: 'COMPLETED', closedAt: at, flags }),
      ...next.writes,
    ],
  };
}

export const lock = (deps: SessionDeps, input: CommitInput<CommitBody>) =>
  commitTask(deps, 'lock', input, { change: (ctx) => lockChange(ctx, input.body) });
