import { STUDY_API_PREFIX, STUDY_ROUTES } from '@logina/contracts/study';
import { canonicalHash } from '@logina/domain';
import type { Hono } from 'hono';
import { respond } from '../../middleware/respond.js';
import { clientAddress } from '../../services/limits.js';
import type { StudyAppEnv } from '../context.js';
import { createSession } from '../services/create-session.js';
import { getCode, getSession, type SessionDeps } from '../services/session.js';
import { start } from '../services/start.js';
import { idempotencyKey, parseBody } from './parse.js';

export function sessionRoutes(app: Hono<StudyAppEnv>, deps: SessionDeps): void {
  const path = (route: { path: string }) => `${STUDY_API_PREFIX}${route.path}`;

  app.post(path(STUDY_ROUTES.createSession), async (c) => {
    const key = idempotencyKey(c);
    const body = await parseBody(c, STUDY_ROUTES.createSession.request);

    const { replay, ...created } = await createSession(deps, {
      uid: c.var.uid,
      address: clientAddress(c, deps.env.TRUSTED_PROXY_HOPS),
      idempotencyKey: key,
      requestId: c.var.requestId,
      body,
    });
    if (replay) c.header('Idempotent-Replay', 'true');
    return respond(c, STUDY_ROUTES.createSession.response, created);
  });

  app.post(path(STUDY_ROUTES.start), async (c) => {
    const key = idempotencyKey(c);
    const body = await parseBody(c, STUDY_ROUTES.start.request);
    const { replay, session } = await start(deps, {
      uid: c.var.uid,
      idempotencyKey: key,
      requestHash: canonicalHash({ route: 'start', body }),
      baseVersion: body.baseVersion,
    });
    if (replay) c.header('Idempotent-Replay', 'true');
    return respond(c, STUDY_ROUTES.start.response, { session });
  });

  app.get(path(STUDY_ROUTES.getSession), async (c) => respond(c, STUDY_ROUTES.getSession.response, await getSession(deps, c.var.uid)));

  app.get(path(STUDY_ROUTES.getCode), async (c) => respond(c, STUDY_ROUTES.getCode.response, await getCode(deps, c.var.uid)));
}
