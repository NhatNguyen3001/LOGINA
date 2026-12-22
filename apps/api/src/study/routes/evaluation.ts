import { SubmitEvaluationReq, STUDY_API_PREFIX, STUDY_ROUTES } from '@logina/contracts/study';
import type { Hono } from 'hono';
import { z } from 'zod';
import { respond } from '../../middleware/respond.js';
import type { StudyAppEnv } from '../context.js';
import { getEvaluation, saveEvaluationDraft, submitEvaluation } from '../services/evaluation.js';
import type { SessionDeps } from '../services/session.js';
import { eventRoute, pendingEvents } from './event-route.js';
import { parseBody } from './parse.js';

/** The contract's body with its events unchecked, and its rule about intent kept. */
const Submit = z
  .object({ ...SubmitEvaluationReq.shape, pendingEvents })
  .strict()
  .refine((body) => SubmitEvaluationReq.safeParse({ ...body, pendingEvents: [] }).success, 'SUBMITTED needs an intent; SKIPPED has none');

export function evaluationRoutes(app: Hono<StudyAppEnv>, deps: SessionDeps): void {
  const path = (route: { path: string }) => `${STUDY_API_PREFIX}${route.path}`;

  app.get(path(STUDY_ROUTES.getEvaluation), async (c) =>
    respond(c, STUDY_ROUTES.getEvaluation.response, await getEvaluation(deps, c.var.uid)),
  );

  app.patch(path(STUDY_ROUTES.saveEvaluationDraft), async (c) => {
    const body = await parseBody(c, STUDY_ROUTES.saveEvaluationDraft.request);
    return respond(c, STUDY_ROUTES.saveEvaluationDraft.response, await saveEvaluationDraft(deps, c.var.uid, body));
  });

  eventRoute(app, deps, 'submitEvaluation', Submit, submitEvaluation);
}
