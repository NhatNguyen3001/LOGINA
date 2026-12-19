import { STUDY_API_PREFIX, STUDY_ROUTES } from '@logina/contracts/study';
import type { Hono } from 'hono';
import { respond } from '../../middleware/respond.js';
import type { StudyAppEnv } from '../context.js';
import { getTask } from '../services/get-task.js';
import { saveDraft } from '../services/save-draft.js';
import type { SessionDeps } from '../services/session.js';
import { parseBody } from './parse.js';

export function taskRoutes(app: Hono<StudyAppEnv>, deps: SessionDeps): void {
  const path = (route: { path: string }) => `${STUDY_API_PREFIX}${route.path}`;

  app.get(path(STUDY_ROUTES.getTask), async (c) => respond(c, STUDY_ROUTES.getTask.response, await getTask(deps, c.var.uid)));

  app.patch(path(STUDY_ROUTES.saveDraft), async (c) => {
    const body = await parseBody(c, STUDY_ROUTES.saveDraft.request);
    return respond(c, STUDY_ROUTES.saveDraft.response, await saveDraft(deps, c.var.uid, body));
  });
}
