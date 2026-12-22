import { LIMITS, STUDY_API_PREFIX, STUDY_ROUTES, EventBatchReq } from '@logina/contracts/study';
import type { Hono } from 'hono';
import { z } from 'zod';
import { respond } from '../../middleware/respond.js';
import type { StudyAppEnv } from '../context.js';
import { sendEvents } from '../services/send-events.js';
import type { SessionDeps } from '../services/session.js';
import { parseBody } from './parse.js';

/** The contract's envelope with its events unchecked, so one bad event never rejects the others. */
const Envelope = EventBatchReq.extend({ events: z.array(z.unknown()).min(1).max(LIMITS.eventsPerBatchMax) });

export function eventRoutes(app: Hono<StudyAppEnv>, deps: SessionDeps): void {
  app.post(`${STUDY_API_PREFIX}${STUDY_ROUTES.sendEvents.path}`, async (c) => {
    const batch = await parseBody(c, Envelope);
    return respond(c, STUDY_ROUTES.sendEvents.response, await sendEvents(deps, c.var.uid, batch));
  });
}
