import { STUDY_ERRORS, type StudyErrorCode } from '@logina/contracts/study/internal';
import { AppError } from '@logina/db';
import type { ErrorHandler } from 'hono';
import { routePath } from 'hono/route';
import type { StudyAppDeps } from '../app.js';
import type { StudyAppEnv } from '../context.js';
import { StudyError } from '../errors.js';

/** A plain AppError (ALREADY_EXISTS from runStudyTx) takes the table values; anything else says nothing. */
function toStudyError(error: Error): StudyError {
  if (error instanceof StudyError) return error;
  if (error instanceof AppError && Object.hasOwn(STUDY_ERRORS, error.code)) {
    return new StudyError(error.code as StudyErrorCode, error.message, error.affectedRefs ? { affectedRefs: error.affectedRefs } : {});
  }
  return new StudyError('INTERNAL', 'Something went wrong. Please try again.');
}

/** Logs carry the route pattern and the error code only: never a message, path, UID, code or answer. */
export function handleStudyError({ log, now }: Pick<StudyAppDeps, 'log' | 'now'>): ErrorHandler<StudyAppEnv> {
  return (error, c) => {
    const known = toStudyError(error);
    const { code, message, status, affectedRefs, retryable, currentStateVersion } = known;
    log({ requestId: c.var.requestId, route: routePath(c), code, durationMs: now().getTime() - c.var.startedAt });
    return c.json(
      { code, message, ...(affectedRefs ? { affectedRefs } : {}), retryable, ...(currentStateVersion === null ? {} : { currentStateVersion }) },
      status,
    );
  };
}
