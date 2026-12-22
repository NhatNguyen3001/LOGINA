import { ExitReq, PauseReq, ResumeReq } from '@logina/contracts/study';
import type { Hono } from 'hono';
import type { StudyAppEnv } from '../context.js';
import { exit, pause, resume } from '../services/lifecycle.js';
import type { SessionDeps } from '../services/session.js';
import { eventRoute, pendingEvents } from './event-route.js';

export function lifecycleRoutes(app: Hono<StudyAppEnv>, deps: SessionDeps): void {
  eventRoute(app, deps, 'pause', PauseReq.extend({ pendingEvents }), pause);
  eventRoute(app, deps, 'resume', ResumeReq, resume);
  eventRoute(app, deps, 'exit', ExitReq.extend({ pendingEvents }), exit);
}
