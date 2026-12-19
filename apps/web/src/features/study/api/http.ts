import { RateLimitDTO } from '@logina/contracts';
import { STUDY_API_PREFIX, STUDY_ERRORS, STUDY_ROUTES, StudyErrorBody, type StudyErrorCode } from '@logina/contracts/study';
import { InvalidStudyResponse, StudyApiError, type StudyApi } from './study-api';

export function createHttpStudyApi(getToken: () => Promise<string>, fetcher: typeof fetch = fetch): StudyApi {
  const methods = Object.entries(STUDY_ROUTES).map(([name, route]) => [
    name,
    async (request: unknown, key?: string) => {
      const headers = new Headers({ Accept: 'application/json' });
      if (route.auth === 'PARTICIPANT') headers.set('Authorization', 'Bearer ' + await getToken());
      if (route.idempotent) {
        if (!key) throw new StudyApiError(400, { code: 'IDEMPOTENCY_KEY_REQUIRED', message: '', retryable: false });
        headers.set('Idempotency-Key', key);
      }
      if (route.request) headers.set('Content-Type', 'application/json');
      const response = await fetcher(STUDY_API_PREFIX + route.path, {
        method: route.method,
        headers,
        body: route.request ? JSON.stringify(request) : undefined,
        cache: 'no-store',
      });
      const payload: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw responseError(response, payload);
      const parsed = route.response.safeParse(payload);
      if (!parsed.success) throw new InvalidStudyResponse();
      return parsed.data;
    },
  ]);
  return Object.fromEntries(methods) as StudyApi;
}

function responseError(response: Response, payload: unknown) {
  const { status } = response;
  if (status === 429) {
    const limit = RateLimitDTO.safeParse(payload);
    const header = response.headers.get('Retry-After');
    const retryAfterMs = header && /^\d+$/.test(header) ? Number(header) * 1000 : 0;
    return new StudyApiError(status, { code: 'RATE_LIMITED', message: '', retryable: true },
      Math.max(limit.success ? limit.data.retryAfterSeconds * 1000 : 0, retryAfterMs));
  }
  const parsed = StudyErrorBody.safeParse(payload);
  if (parsed.success) {
    const { code, message, currentStateVersion } = parsed.data;
    const definition = Object.hasOwn(STUDY_ERRORS, code) ? STUDY_ERRORS[code as StudyErrorCode] : undefined;
    return new StudyApiError(status, { code, message, currentStateVersion, retryable: definition?.retryable ?? status >= 500 });
  }
  return new StudyApiError(status, {
    code: status === 401 ? 'UNAUTHENTICATED' : 'INTERNAL',
    message: '',
    retryable: status >= 500,
  });
}
