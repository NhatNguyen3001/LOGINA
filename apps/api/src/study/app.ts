import { randomUUID } from 'node:crypto';
import type { Rng } from '@logina/domain/study';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { CodeCipher } from './code-cipher.js';
import type { StudyEnv } from './config.js';
import { StudyContentCache } from './content-cache.js';
import type { StudyAppEnv } from './context.js';
import { StudyError } from './errors.js';
import { studyAuth } from './middleware/auth.js';
import { handleStudyError } from './middleware/errors.js';
import { debriefRoutes } from './routes/debrief.js';
import { evaluationRoutes } from './routes/evaluation.js';
import { eventRoutes } from './routes/events.js';
import { lifecycleRoutes } from './routes/lifecycle.js';
import { publicRoutes } from './routes/public.js';
import { sessionRoutes } from './routes/session.js';
import { taskRoutes } from './routes/task.js';

export interface StudyAppDeps {
  env: StudyEnv;
  db: Firestore;
  identityDb: Firestore;
  /** Cloud calls a developer account cannot make are injected (tests and dev:study pass fakes). */
  verifyToken: (idToken: string, checkRevoked: boolean) => Promise<DecodedIdToken>;
  signUrl: (objectName: string, ttlSeconds: number) => Promise<string>;
  cipher: CodeCipher;
  rng: Rng;
  now: () => Date;
  log: (entry: { requestId: string; route: string; code: string; durationMs: number }) => void;
}

/** The study API: health and `/api/v1/study/*`. It never mounts a hackathon route or session. */
export function createStudyApp(deps: StudyAppDeps): Hono<StudyAppEnv> {
  const app = new Hono<StudyAppEnv>();

  app.use('*', async (c, next) => {
    const requestId = randomUUID();
    c.set('requestId', requestId);
    c.set('startedAt', deps.now().getTime());
    await next();
    c.header('X-Request-Id', requestId);
    c.header('Cache-Control', 'private, no-store');
  });
  app.onError(handleStudyError(deps));
  // No route takes query parameters, so none can act as a hidden flag.
  app.use('/api/v1/*', async (c, next) => {
    if (new URL(c.req.url).search !== '') throw new StudyError('VALIDATION_FAILED', 'Unknown query parameter.');
    await next();
  });

  // Before any read: an oversized body costs nothing.
  app.use(
    '/api/v1/*',
    bodyLimit({
      maxSize: deps.env.STUDY_MAX_BODY_BYTES,
      onError: () => {
        throw new StudyError('PAYLOAD_TOO_LARGE', 'The request is too large.');
      },
    }),
  );

  const services = { ...deps, content: new StudyContentCache(deps.db) };
  app.get('/api/v1/health', (c) => c.json({ ok: true }));
  // Registered before the auth middleware, so these answer without a token.
  publicRoutes(app, services);
  app.use('/api/v1/study/*', studyAuth(deps));
  sessionRoutes(app, services);
  taskRoutes(app, services);
  eventRoutes(app, services);
  evaluationRoutes(app, services);
  lifecycleRoutes(app, services);
  debriefRoutes(app, services);

  return app;
}
