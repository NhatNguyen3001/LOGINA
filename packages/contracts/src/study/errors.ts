import { z } from 'zod';

/**
 * Every study error code, its HTTP status and what the client does. Messages sent to the browser are
 * generic; the web shows its own Vietnamese text per code (i18n keys study.errors.<CODE>).
 */
export const STUDY_ERRORS = {
  VALIDATION_FAILED: { status: 400, retryable: false, client: 'Bug or stale tab: reload the session, never resend the same body.' },
  INVALID_ANSWER: { status: 400, retryable: false, client: 'Answer does not fit the question: keep the draft, show the inline message.' },
  INVALID_CONSENT_VERSION: { status: 400, retryable: false, client: 'Forms changed: reload the forms and ask again.' },
  IDEMPOTENCY_KEY_REQUIRED: { status: 400, retryable: false, client: 'Client bug.' },
  UNAUTHENTICATED: { status: 401, retryable: true, client: 'Renew the anonymous session once, then retry; if the UID changed, follow the identity-loss path.' },
  NOT_ELIGIBLE: { status: 403, retryable: false, client: 'Show the not-eligible end screen.' },
  CONSENT_REQUIRED: { status: 403, retryable: false, client: 'Route to the consent screen.' },
  COLLECTION_CLOSED: { status: 403, retryable: false, client: 'Show the study-closed screen; existing sessions continue.' },
  SESSION_BLOCKED: { status: 403, retryable: false, client: 'Withdrawn or blocked: drop queued events, show the completion screen without the code.' },
  SESSION_NOT_FOUND: { status: 404, retryable: false, client: 'No session for this browser: landing page.' },
  RESOURCE_NOT_FOUND: { status: 404, retryable: false, client: 'Reload the session and route with routeFor.' },
  VERSION_CONFLICT: { status: 409, retryable: false, client: 'Stale baseVersion: GET /session, re-route; the user may act again with a new key.' },
  INVALID_PHASE: { status: 409, retryable: false, client: 'Action not legal now: GET /session and re-route; never retry.' },
  SESSION_PAUSED: { status: 409, retryable: false, client: 'Route to the pause screen.' },
  ALREADY_EXISTS: { status: 409, retryable: false, client: 'This browser already has a session: GET /session and route.' },
  SESSION_ENDED: { status: 410, retryable: false, client: 'Experiment part is over (completed, exited or expired): GET /session, route to debrief.' },
  PAYLOAD_TOO_LARGE: { status: 413, retryable: false, client: 'Send fewer pending events (oldest first) and the rest by batch.' },
  IDEMPOTENCY_KEY_REUSED: { status: 422, retryable: false, client: 'Client bug: a key was reused for a different body.' },
  RATE_LIMITED: { status: 429, retryable: true, client: 'Wait retryAfterSeconds (existing RateLimitDTO body), keep the outbox.' },
  INTERNAL: { status: 500, retryable: true, client: 'Retry with the same key and backoff.' },
  TEMPORARY_UNAVAILABLE: { status: 503, retryable: true, client: 'Retry with the same key and backoff.' },
} as const;
export type StudyErrorCode = keyof typeof STUDY_ERRORS;

/** Repo error shape plus two optional study fields. RATE_LIMITED keeps its existing body instead. */
export const StudyErrorBody = z
  .object({
    code: z.string(),
    message: z.string(),
    affectedRefs: z.array(z.string()).optional(),
    retryable: z.boolean().optional(),
    currentStateVersion: z.number().int().nonnegative().optional(),
  })
  .strict();
export type StudyErrorBody = z.infer<typeof StudyErrorBody>;
