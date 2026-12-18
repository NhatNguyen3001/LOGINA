import { AppError } from '@logina/db';
import type { ErrorHandler } from 'hono';
import { routePath } from 'hono/route';
import type { StudyAppDeps } from '../app.js';
import type { StudyAppEnv } from '../context.js';
import { StudyError } from '../errors.js';

/** Logs carry the route pattern and the error code only: never a message, path, UID, code or answer. */
export function handleStudyError({ log, now }: Pick<StudyAppDeps, 'log' | 'now'>): ErrorHandler<StudyAppEnv> {
  return (error, c) => {
    const known =
      error instanceof StudyError ? error
      : error instanceof AppError ? new StudyError(error.code, error.status, error.message, error.affectedRefs ? { affectedRefs: error.affectedRefs } : {})
      : new StudyError('INTERNAL', 500, 'Something went wrong. Please try again.');
    const { code, message, status, affectedRefs, retryable, currentStateVersion } = known;
    log({ requestId: c.var.requestId, route: routePath(c), code, durationMs: now().getTime() - c.var.startedAt });
    return c.json(
      { code, message, ...(affectedRefs ? { affectedRefs } : {}), retryable, ...(currentStateVersion === null ? {} : { currentStateVersion }) },
      status,
    );
  };
}
