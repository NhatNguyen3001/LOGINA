const defaults = [1000, 2000, 4000, 8000, 15000] as const;

function positiveInteger(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return;
  const number = Number(value);
  if (Number.isSafeInteger(number) && number > 0) return number;
}

export function readStudyConfig(env: Record<string, unknown>) {
  const backoff = env.VITE_STUDY_RETRY_BACKOFF_MS;
  const retryBackoffMs = typeof backoff === 'string' ? backoff.split(',').map(positiveInteger) : [];
  return {
    draftDebounceMs: positiveInteger(env.VITE_STUDY_DRAFT_DEBOUNCE_MS) ?? 1000,
    draftGiveUpMs: positiveInteger(env.VITE_STUDY_DRAFT_GIVE_UP_MS) ?? 3000,
    requestTimeoutMs: positiveInteger(env.VITE_STUDY_REQUEST_TIMEOUT_MS) ?? 20_000,
    q5IdleMs: positiveInteger(env.VITE_STUDY_Q5_IDLE_MS) ?? 1000,
    eventFlushMs: positiveInteger(env.VITE_STUDY_EVENT_FLUSH_MS) ?? 5000,
    eventFlushCount: positiveInteger(env.VITE_STUDY_EVENT_FLUSH_COUNT) ?? 20,
    outboxMax: positiveInteger(env.VITE_STUDY_OUTBOX_MAX) ?? 2000,
    challengeRetryLimit: positiveInteger(env.VITE_STUDY_CHALLENGE_RETRY_LIMIT) ?? 3,
    retryBackoffMs: retryBackoffMs.length && retryBackoffMs.every((value) => value !== undefined) ? retryBackoffMs : defaults,
  };
}

export const studyConfig = readStudyConfig(import.meta.env);
