import { STUDY_API_PREFIX, STUDY_ROUTES } from '@logina/contracts/study';
import { canonicalHash } from '@logina/domain';
import type { Hono } from 'hono';
import { respond } from '../../middleware/respond.js';
import type { StudyAppEnv } from '../context.js';
import { acknowledgeDebrief, getCompletion, getDebrief } from '../services/debrief.js';
import { finalConsent, getFinalForm } from '../services/final-consent.js';
import type { SessionDeps } from '../services/session.js';
import { idempotencyKey, parseBody } from './parse.js';

/** After the experiment part: none of these looks at expiry or the collection gate. */
export function debriefRoutes(app: Hono<StudyAppEnv>, deps: SessionDeps): void {
  const path = (route: { path: string }) => `${STUDY_API_PREFIX}${route.path}`;

  app.get(path(STUDY_ROUTES.getDebrief), async (c) => respond(c, STUDY_ROUTES.getDebrief.response, await getDebrief(deps, c.var.uid)));

  app.post(path(STUDY_ROUTES.acknowledgeDebrief), async (c) => {
    const key = idempotencyKey(c);
    const body = await parseBody(c, STUDY_ROUTES.acknowledgeDebrief.request);
    const { replay, session } = await acknowledgeDebrief(deps, {
      uid: c.var.uid,
      idempotencyKey: key,
      requestHash: canonicalHash({ route: 'acknowledgeDebrief', body }),
      ...body,
    });
    if (replay) c.header('Idempotent-Replay', 'true');
    return respond(c, STUDY_ROUTES.acknowledgeDebrief.response, { session });
  });

  app.get(path(STUDY_ROUTES.getFinalForm), async (c) =>
    respond(c, STUDY_ROUTES.getFinalForm.response, await getFinalForm(deps, c.var.uid)),
  );

  app.post(path(STUDY_ROUTES.finalConsent), async (c) => {
    const key = idempotencyKey(c);
    const body = await parseBody(c, STUDY_ROUTES.finalConsent.request);
    const { replay, session } = await finalConsent(deps, { uid: c.var.uid, idempotencyKey: key, requestId: c.var.requestId, body });
    if (replay) c.header('Idempotent-Replay', 'true');
    return respond(c, STUDY_ROUTES.finalConsent.response, { session });
  });

  app.get(path(STUDY_ROUTES.getCompletion), async (c) =>
    respond(c, STUDY_ROUTES.getCompletion.response, await getCompletion(deps, c.var.uid)),
  );
}
