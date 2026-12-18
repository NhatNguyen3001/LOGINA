import type { MiddlewareHandler } from 'hono';
import type { StudyAppDeps } from '../app.js';
import type { StudyAppEnv } from '../context.js';
import { StudyError } from '../errors.js';

const unauthenticated = (): StudyError => new StudyError('UNAUTHENTICATED', 401, 'Sign-in is required.', { retryable: true });

/** Anonymous research users only; a revoked token is checked for on every write. */
export function studyAuth({ verifyToken }: Pick<StudyAppDeps, 'verifyToken'>): MiddlewareHandler<StudyAppEnv> {
  return async (c, next) => {
    const token = /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '')?.[1];
    if (!token) throw unauthenticated();
    const decoded = await verifyToken(token, c.req.method !== 'GET').catch(() => {
      throw unauthenticated();
    });
    if (decoded.firebase.sign_in_provider !== 'anonymous') throw unauthenticated();
    c.set('uid', decoded.uid);
    await next();
  };
}
