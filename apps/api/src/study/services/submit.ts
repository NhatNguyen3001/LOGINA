import { attempts, evaluations } from '@logina/db/study';
import type { Change } from '../run-transition.js';
import { commitAnswer } from './lock.js';
import type { SessionDeps } from './session.js';
import { advance, commitTask, eventOn, type CommitBody, type CommitInput, type TaskContext } from './task-commit.js';

/** T7. */
function submitChange(ctx: TaskContext, body: CommitBody): Change {
  const { db, content, session, attempt, now, ids } = ctx;
  const at = now.toISOString();
  const { score: finalScore, write } = commitAnswer(ctx, body, 'FINAL');
  const where = [session.sessionId, attempt.attemptId] as [string, string];
  const events = [
    eventOn(ctx, {
      eventType: 'FINAL_ANSWER_SUBMITTED',
      commitId: ids.commit,
      clientActionTime: body.actionTime,
      attemptPhase: 'CLOSED',
      attemptOutcome: 'COMPLETED',
    }),
  ];
  const writes: Change['writes'] = [
    write,
    (tx) => attempts.update(tx, db, where, { finalScore, submittedAt: at, phase: 'CLOSED', outcome: 'COMPLETED', closedAt: at }),
    (tx) =>
      evaluations.create(tx, db, where, {
        attemptId: attempt.attemptId,
        assignmentId: attempt.assignmentId!,
        status: 'PENDING',
        draft: { intent: null, explanation: null },
        draftSeq: 0,
        createdAt: at,
        closedAt: null,
      }),
  ];
  const completedCount = session.completedCount + 1;

  if (content.config.evaluationTiming === 'AFTER_EACH') {
    return {
      patch: { completedCount, stage: 'EVALUATION', currentAttemptId: null, currentPhase: null, currentEvaluationAttemptId: attempt.attemptId },
      events,
      writes,
    };
  }
  const next = advance(ctx);
  return {
    patch: { evaluationQueue: [...session.evaluationQueue, attempt.attemptId], ...next.patch, completedCount },
    events: [...events, ...next.events],
    writes: [...writes, ...next.writes],
  };
}

export const submit = (deps: SessionDeps, input: CommitInput<CommitBody>) =>
  commitTask(deps, 'submit', input, { change: (ctx) => submitChange(ctx, input.body) });
