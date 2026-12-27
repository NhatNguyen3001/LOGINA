import { describe, expect, it, vi } from 'vitest';
import { studyExamples } from '@logina/contracts/examples';
import { createHttpStudyApi } from '@/features/study/api/http';
import { runAction } from '@/features/study/api/actions';
import { createFakeStudyApi } from '@/features/study/api/fake';

describe('Study API', () => {
  it('F-02.1 authenticates participant routes and sends exact JSON and idempotency headers', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => Response.json(
      String(url).endsWith('/information') ? studyExamples.information : { session: studyExamples.taskQ1Initial.session },
    ));
    const token = vi.fn(async () => 'token');
    const api = createHttpStudyApi(token, fetch);
    await api.getInformation();
    expect(token).not.toHaveBeenCalled();
    await api.start({ baseVersion: 1, codeSavedConfirmed: true }, 'key');
    const [path, init] = fetch.mock.calls[1]!;
    expect(path).toBe('/api/v1/study/session/start');
    expect(init).toMatchObject({ method: 'POST', body: '{"baseVersion":1,"codeSavedConfirmed":true}' });
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer token');
    expect(new Headers(init?.headers).get('Idempotency-Key')).toBe('key');
  });
  it('F-02.2 rejects an invalid participant DTO', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ ...studyExamples.information, extra: true }));
    await expect(createHttpStudyApi(async () => '', fetch).getInformation()).rejects.toMatchObject({ name: 'InvalidStudyResponse' });
  });
  it('F-02.3 retries the same key and uses a new key on a new action', async () => {
    const call = vi.fn<(key: string) => Promise<void>>().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(undefined);
    const newKey = vi.fn<() => string>().mockReturnValueOnce('first').mockReturnValueOnce('second');
    const options = { newKey, backoffMs: [1], sleep: async () => {} };
    await runAction(call, options);
    await runAction(call, options);
    expect(call.mock.calls).toEqual([['first'], ['first'], ['second']]);
  });
  it('F-02.3 respects Retry-After when the 429 body is unavailable', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status: 429, headers: { 'Retry-After': '5' } }));
    await expect(createHttpStudyApi(async () => '', fetch).getInformation()).rejects.toMatchObject({ retryAfterMs: 5000, body: { code: 'RATE_LIMITED', retryable: true } });
  });
  it('F-02.3 a request with no answer, or an answer that stops halfway, ends as a network failure', async () => {
    const stalled = (signal: AbortSignal) => new Promise<never>((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); });
    const silent = vi.fn<typeof globalThis.fetch>((_url, init) => stalled(init!.signal!));
    await expect(createHttpStudyApi(async () => '', silent, 20).getInformation()).rejects.toBeInstanceOf(TypeError);
    const halfway = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      const response = Response.json({});
      vi.spyOn(response, 'json').mockImplementation(() => stalled(init!.signal!));
      return response;
    });
    await expect(createHttpStudyApi(async () => '', halfway, 20).getInformation()).rejects.toBeInstanceOf(TypeError);
  });
  it('F-02.7 the fake names a wrong answer like the real API', async () => {
    const { question, session } = studyExamples.taskQ4Initial;
    const slots = question.interaction.type === 'Q4' ? question.interaction.slots : [];
    await expect(createFakeStudyApi().lock({
      attemptId: question.attemptId, baseVersion: session.stateVersion, confidence: 2, pendingEvents: [],
      answer: { type: 'Q4', placements: Object.fromEntries(slots.map(({ id }) => [id, 'the-same-card'])) },
      actionTime: { clockSegmentId: crypto.randomUUID(), sequenceEpochId: crypto.randomUUID(), clientTimestamp: new Date().toISOString(), elapsedMs: 1, lastAllocatedSequence: 0 },
    }, 'lock')).rejects.toMatchObject({ body: { code: 'INVALID_ANSWER' } });
  });
  it('F-02.7 replays a start key but refuses a second Start action', async () => {
    const api = createFakeStudyApi();
    const { studyId, studyVersion, informationVersion } = await api.getInformation();
    const { formA } = await api.getForms();
    const { session } = await api.createSession({
      studyId, studyVersion, informationVersion, eligibility: { isAdult: true, isUniversityStudent: true },
      consent: { consentVersion: formA.version, decision: 'ACCEPTED', acknowledgements: Object.fromEntries(formA.statements.map(({ id }) => [id, true])) },
    }, 'create');
    const req = { baseVersion: session.stateVersion, codeSavedConfirmed: true } as const;
    const result = await api.start(req, 'start');
    expect(await api.start(req, 'start')).toMatchObject({ session: { stateVersion: result.session.stateVersion, stage: 'TASK' } });
    await expect(api.start({ ...req, baseVersion: result.session.stateVersion }, 'start-again')).rejects.toMatchObject({ status: 409, body: { code: 'INVALID_PHASE' } });
  });
});
