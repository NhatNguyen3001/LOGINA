import { ClientUuid, STUDY_API_PREFIX, STUDY_ROUTES } from '@logina/contracts/study';
import type { Hono } from 'hono';
import { respond } from '../../middleware/respond.js';
import { clientAddress } from '../../services/limits.js';
import type { StudyAppEnv } from '../context.js';
import { StudyError } from '../errors.js';
import { createSession } from '../services/create-session.js';
import { getCode, getSession, type SessionDeps } from '../services/session.js';

export function sessionRoutes(app: Hono<StudyAppEnv>, deps: SessionDeps): void {
  const path = (route: { path: string }) => `${STUDY_API_PREFIX}${route.path}`;

  app.post(path(STUDY_ROUTES.createSession), async (c) => {
    const key = ClientUuid.safeParse(c.req.header('Idempotency-Key'));
    if (!key.success) throw new StudyError('IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required.');
    const body = STUDY_ROUTES.createSession.request.safeParse(await c.req.json().catch(() => undefined));
    if (!body.success) throw new StudyError('VALIDATION_FAILED', 'The request body does not fit.');

    const { replay, ...created } = await createSession(deps, {
      uid: c.var.uid,
      address: clientAddress(c, deps.env.TRUSTED_PROXY_HOPS),
      idempotencyKey: key.data,
      requestId: c.var.requestId,
      body: body.data,
    });
    if (replay) c.header('Idempotent-Replay', 'true');
    return respond(c, STUDY_ROUTES.createSession.response, created);
  });

  app.get(path(STUDY_ROUTES.getSession), async (c) => respond(c, STUDY_ROUTES.getSession.response, await getSession(deps, c.var.uid)));

  app.get(path(STUDY_ROUTES.getCode), async (c) => respond(c, STUDY_ROUTES.getCode.response, await getCode(deps, c.var.uid)));
}
