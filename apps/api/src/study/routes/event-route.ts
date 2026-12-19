import { LIMITS, STUDY_API_PREFIX, STUDY_ROUTES } from '@logina/contracts/study';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { respond } from '../../middleware/respond.js';
import type { StudyAppEnv } from '../context.js';
import type { SessionDeps } from '../services/session.js';
import type { CommitInput, CommitResult } from '../services/task-commit.js';
import { idempotencyKey, parseBody } from './parse.js';

/** The contract's bodies are parsed with their events unchecked: one bad event never fails a commit. */
export const pendingEvents = z.array(z.unknown()).max(LIMITS.pendingEventsPerCommitMax);

type EventRouteName = 'lock' | 'submit' | 'skip' | 'submitEvaluation' | 'pause' | 'exit' | 'resume';

/** An idempotent, versioned POST that moves the session. */
export function eventRoute<Body>(
  app: Hono<StudyAppEnv>,
  deps: SessionDeps,
  name: EventRouteName,
  schema: z.ZodType<Body>,
  run: (deps: SessionDeps, input: CommitInput<Body>) => Promise<CommitResult>,
): void {
  app.post(`${STUDY_API_PREFIX}${STUDY_ROUTES[name].path}`, async (c: Context<StudyAppEnv>) => {
    const key = idempotencyKey(c);
    const body = await parseBody(c, schema);
    const { replay, session, eventAck } = await run(deps, { uid: c.var.uid, idempotencyKey: key, body });
    if (replay) c.header('Idempotent-Replay', 'true');
    // Resume answers with the session alone.
    return respond(c, STUDY_ROUTES[name].response, name === 'resume' ? { session } : { session, eventAck });
  });
}
