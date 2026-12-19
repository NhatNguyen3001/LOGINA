import { ChallengeReq, CommitReq, LIMITS, SkipReq, STUDY_API_PREFIX, STUDY_ROUTES } from '@logina/contracts/study';
import type { Hono } from 'hono';
import { z } from 'zod';
import { respond } from '../../middleware/respond.js';
import type { StudyAppEnv } from '../context.js';
import { challenge } from '../services/challenge.js';
import { getTask } from '../services/get-task.js';
import { lock } from '../services/lock.js';
import { saveDraft } from '../services/save-draft.js';
import type { SessionDeps } from '../services/session.js';
import { skip } from '../services/skip.js';
import { submit } from '../services/submit.js';
import type { CommitInput, CommitResult } from '../services/task-commit.js';
import { idempotencyKey, parseBody } from './parse.js';

/** The contract's bodies with their events unchecked: one bad event never fails a commit. */
const pendingEvents = z.array(z.unknown()).max(LIMITS.pendingEventsPerCommitMax);
const Commit = CommitReq.extend({ pendingEvents });
const Skip = SkipReq.extend({ pendingEvents });

export function taskRoutes(app: Hono<StudyAppEnv>, deps: SessionDeps): void {
  const path = (route: { path: string }) => `${STUDY_API_PREFIX}${route.path}`;

  app.get(path(STUDY_ROUTES.getTask), async (c) => respond(c, STUDY_ROUTES.getTask.response, await getTask(deps, c.var.uid)));

  const commitRoute = <Body>(
    name: 'lock' | 'submit' | 'skip',
    schema: z.ZodType<Body>,
    run: (deps: SessionDeps, input: CommitInput<Body>) => Promise<CommitResult>,
  ) =>
    app.post(path(STUDY_ROUTES[name]), async (c) => {
      const key = idempotencyKey(c);
      const body = await parseBody(c, schema);
      const { replay, ...result } = await run(deps, { uid: c.var.uid, idempotencyKey: key, body });
      if (replay) c.header('Idempotent-Replay', 'true');
      return respond(c, STUDY_ROUTES[name].response, result);
    });
  commitRoute('lock', Commit, lock);
  commitRoute('submit', Commit, submit);
  commitRoute('skip', Skip, skip);

  app.post(path(STUDY_ROUTES.challenge), async (c) => {
    // No operation record: asking again is a natural replay.
    idempotencyKey(c);
    const { attemptId } = await parseBody(c, ChallengeReq);
    return respond(c, STUDY_ROUTES.challenge.response, await challenge(deps, c.var.uid, attemptId));
  });

  app.patch(path(STUDY_ROUTES.saveDraft), async (c) => {
    const body = await parseBody(c, STUDY_ROUTES.saveDraft.request);
    return respond(c, STUDY_ROUTES.saveDraft.response, await saveDraft(deps, c.var.uid, body));
  });
}
