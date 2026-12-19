import type { MiddlewareHandler } from 'hono';
import type { AppDeps, AppEnv } from '../context.js';
import { snapshotVersion } from '@logina/db';
import { refreshWorkspace } from '../services/demo.js';
import { ensureWorkspace } from '../services/workspace.js';
import { AppError } from './errors.js';
import { enforce } from './rate-limit.js';

/** 02-TRD section 4: the API path decides the side, since one session can use both. */
const STUDENT_ROUTES = [/^\/me\/assignments(\/runs)?$/, /^\/assignments\/[^/]+\/attempts(\/restart)?$/, /^\/attempts\/[^/]+\/tasks(\/|$)/, /^\/attempts\/[^/]+\/(feedback|reset)$/];
const NEUTRAL_ROUTES = [/^\/me$/, /^\/me\/consent$/, /^\/limits$/];

type Side = 'teacher' | 'student' | 'neutral';
const VERSION_TTL_MS = 60_000;

export function sideOf(path: string): Side {
  const route = path.replace(/^\/api\/v1/, '');
  if (NEUTRAL_ROUTES.some((pattern) => pattern.test(route))) return 'neutral';
  if (STUDENT_ROUTES.some((pattern) => pattern.test(route))) return 'student';
  return 'teacher';
}

const rejected = (): AppError => new AppError('UNAUTHENTICATED', 401, 'Sign-in is required.');

export function resolveSession(deps: AppDeps): MiddlewareHandler<AppEnv> {
  const { db, config, files } = deps;
  const ready = config.readySnapshot;
  /** Looked up at most once a minute, so a request does not pay for it. A missing snapshot is not remembered. */
  let known: { at: number; version: string } | null = null;
  const demoVersion = async (id: string): Promise<string | null> => {
    const now = deps.now().getTime();
    if (known && now - known.at <= VERSION_TTL_MS) return known.version;
    const version = await snapshotVersion(db, id);
    known = version ? { at: now, version } : null;
    return version;
  };
  return async (c, next) => {
    const { uid, anonymous } = c.var.session;
    if (anonymous !== config.noSignIn) throw rejected();
    if (!config.noSignIn) throw new AppError('NOT_IMPLEMENTED', 401, 'Accounts are not available in this build.');

    const version = ready ? await demoVersion(ready) : null;
    const { schoolId, teacherUid, classId } = await ensureWorkspace(db, uid, {
      ...(ready ? { snapshotId: ready } : {}),
      version,
      ...(ready && version ? { rebuild: (workspace) => refreshWorkspace(db, files, workspace, ready, version) } : {}),
      beforeCreate: () => enforce(deps, c, 'SESSION'),
    });
    const side = sideOf(c.req.path);
    if (side === 'teacher') c.set('user', { uid: teacherUid, role: 'teacher', schoolId, classIds: [classId] });
    else c.set('user', { uid, role: side === 'student' ? 'student' : 'demo', schoolId, classIds: [classId] });
    await next();
  };
}
