import { STUDY_ERRORS, type StudyErrorCode } from '@logina/contracts/study/internal';
import { AppError } from '@logina/db';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { StudyAppEnv } from '../../src/study/context.js';
import { StudyError } from '../../src/study/errors.js';
import { handleStudyError } from '../../src/study/middleware/errors.js';

const answer = async (error: Error) => {
  const app = new Hono<StudyAppEnv>();
  app.onError(handleStudyError({ log: () => {}, now: () => new Date() }));
  app.get('/', () => {
    throw error;
  });
  const res = await app.request('/');
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe('study error codes', () => {
  it('B-02.7 every STUDY_ERRORS code gives its status and retryable flag in the error body', async () => {
    for (const [code, spec] of Object.entries(STUDY_ERRORS)) {
      const { status, body } = await answer(new StudyError(code as StudyErrorCode, 'Message.'));
      expect(status, code).toBe(spec.status);
      expect(body, code).toEqual({ code, message: 'Message.', retryable: spec.retryable });
    }
  });

  it('B-02.7 a plain AppError with a study code takes the table values, any other code is INTERNAL', async () => {
    expect(await answer(new AppError('ALREADY_EXISTS', 409, 'Exists.'))).toEqual({
      status: 409,
      body: { code: 'ALREADY_EXISTS', message: 'Exists.', retryable: false },
    });
    expect(await answer(new AppError('SOMETHING_ELSE', 400, 'internal detail'))).toMatchObject({
      status: 500,
      body: { code: 'INTERNAL', retryable: true },
    });
  });
});
