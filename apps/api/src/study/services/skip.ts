import { attempts } from '@logina/db/study';
import type { Change } from '../run-transition.js';
import type { SessionDeps } from './session.js';
import { advance, commitTask, eventOn, type CommitInput, type SkipBody, type TaskContext } from './task-commit.js';

/** T8: whatever is already written for the attempt stays. */
function skipChange(ctx: TaskContext, body: SkipBody): Change {
  const { db, session, attempt, now } = ctx;
  const at = now.toISOString();
  const next = advance(ctx);
  return {
    patch: { ...next.patch, skippedCount: session.skippedCount + 1 },
    events: [
      eventOn(ctx, { eventType: 'TASK_SKIPPED', clientActionTime: body.actionTime, attemptPhase: 'CLOSED', attemptOutcome: 'SKIPPED' }),
      ...next.events,
    ],
    writes: [
      (tx) =>
        attempts.update(tx, db, [session.sessionId, attempt.attemptId], {
          phase: 'CLOSED',
          outcome: 'SKIPPED',
          closedAt: at,
          skippedInPhase: session.currentPhase,
        }),
      ...next.writes,
    ],
  };
}

export const skip = (deps: SessionDeps, input: CommitInput<SkipBody>) =>
  commitTask(deps, 'skip', input, {
    allowed: (content) => content.config.skipEnabled,
    change: (ctx) => skipChange(ctx, input.body),
  });
