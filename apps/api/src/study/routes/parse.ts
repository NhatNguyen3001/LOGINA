import { ClientUuid } from '@logina/contracts/study';
import type { Context } from 'hono';
import type { z } from 'zod';
import { StudyError } from '../errors.js';

export function idempotencyKey(c: Context): string {
  const key = ClientUuid.safeParse(c.req.header('Idempotency-Key'));
  if (!key.success) throw new StudyError('IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required.');
  return key.data;
}

export async function parseBody<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const body = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!body.success) {
    // Only the answer is wrong (a repeated card, no blank): the client keeps its draft and says so.
    if (body.error.issues.every((issue) => issue.path[0] === 'answer')) {
      throw new StudyError('INVALID_ANSWER', 'The answer does not fit the question.');
    }
    throw new StudyError('VALIDATION_FAILED', 'The request body does not fit.');
  }
  return body.data;
}
