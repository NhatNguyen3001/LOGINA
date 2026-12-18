import { randomUUID } from 'node:crypto';
import type { Rng } from '@logina/domain/study';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { Hono } from 'hono';
import { rejectUnknownQuery } from '../middleware/strict-query.js';
import type { StudyEnv } from './config.js';
import type { StudyAppEnv } from './context.js';
import { studyAuth } from './middleware/auth.js';
import { handleStudyError } from './middleware/errors.js';

export interface StudyAppDeps {
  env: StudyEnv;
  db: Firestore;
  identityDb: Firestore;
  /** Cloud calls a developer account cannot make are injected (tests and dev:study pass fakes). */
  verifyToken: (idToken: string, checkRevoked: boolean) => Promise<DecodedIdToken>;
  signUrl: (objectName: string, ttlSeconds: number) => Promise<string>;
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
  app.use('/api/v1/*', rejectUnknownQuery);

  app.get('/api/v1/health', (c) => c.json({ ok: true }));
  app.use('/api/v1/study/*', studyAuth(deps));

  return app;
}
