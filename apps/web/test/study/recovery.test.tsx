import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { studyExamples as ex } from '@logina/contracts/examples';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { useStudyAction } from '@/features/study/api/actions';
import { createFakeStudyApi } from '@/features/study/api/fake';
import { redirectForStudy } from '@/features/study/api/guard';
import { StudyApiProvider } from '@/features/study/api/provider';
import { applySession, useStudySession } from '@/features/study/api/session';
import { StudyApiError } from '@/features/study/api/study-api';

it('F-02.4 refetches session on VERSION_CONFLICT and chooses the authoritative route', async () => {
  const api = createFakeStudyApi();
  vi.spyOn(api, 'getSession').mockResolvedValueOnce({ session: ex.sessionCreated.session })
    .mockResolvedValue({ session: ex.taskQ1Initial.session });
  vi.spyOn(api, 'start').mockRejectedValue(new StudyApiError(409, { code: 'VERSION_CONFLICT', message: '', retryable: false }));
  const client = new QueryClient();
  const { result } = renderHook(() => ({ session: useStudySession(), action: useStudyAction('start') }), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><StudyApiProvider api={api}>{children}</StudyApiProvider></QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.session.data?.stage).toBe('INSTRUCTIONS'));
  await act(async () => {
    await expect(result.current.action.run({ baseVersion: 1, codeSavedConfirmed: true })).rejects.toThrow('VERSION_CONFLICT');
  });
  await waitFor(() => expect(redirectForStudy('/study/instructions', result.current.session.data ?? null, null)).toBe('/study/task'));
  expect(api.getSession).toHaveBeenCalledTimes(2);
});

it('F-04.5 shares one in-flight action across duplicate invocations', async () => {
  const api = createFakeStudyApi();
  let confirm!: (value: Awaited<ReturnType<typeof api.start>>) => void;
  const send = vi.spyOn(api, 'start').mockImplementation(() => new Promise((resolve) => { confirm = resolve; }));
  const client = new QueryClient();
  const { result } = renderHook(() => useStudyAction('start'), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><StudyApiProvider api={api}>{children}</StudyApiProvider></QueryClientProvider>,
  });
  const request = { baseVersion: 1, codeSavedConfirmed: true } as const;
  await act(async () => {
    const first = result.current.run(request);
    expect(result.current.run(request)).toBe(first);
    expect(send).toHaveBeenCalledOnce();
    confirm({ session: ex.taskQ1Initial.session });
    await first;
  });
});

it('F-02.5 a pre-consent GET returning late cannot erase the created session', async () => {
  const api = createFakeStudyApi();
  let completeRead!: () => void;
  const read = vi.spyOn(api, 'getSession').mockImplementation(() => new Promise((_resolve, reject) => {
    completeRead = () => reject(new StudyApiError(404, { code: 'SESSION_NOT_FOUND', message: '', retryable: false }));
  }));
  const client = new QueryClient();
  const { result } = renderHook(() => useStudySession(), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><StudyApiProvider api={api}>{children}</StudyApiProvider></QueryClientProvider>,
  });
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  await act(async () => {
    applySession(client, ex.sessionCreated.session);
    completeRead();
  });
  await waitFor(() => expect(result.current.isFetching).toBe(false));
  expect(result.current.data).toEqual(ex.sessionCreated.session);
});

it('F-02.3 F-06.2 manual challenge retry preserves the key and waits for Retry-After', async () => {
  const api = createFakeStudyApi();
  const challenge = vi.spyOn(api, 'challenge')
    .mockRejectedValueOnce(new StudyApiError(429, { code: 'RATE_LIMITED', message: '', retryable: true }, 1000))
    .mockResolvedValue(ex.challenge);
  const client = new QueryClient();
  const { result } = renderHook(() => useStudyAction('challenge'), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><StudyApiProvider api={api}>{children}</StudyApiProvider></QueryClientProvider>,
  });
  const request = { attemptId: ex.taskQ1Initial.question.attemptId };
  const options = { key: 'one-challenge-delivery', maxRetries: 0 };
  await act(async () => {
    await expect(result.current.run(request, options)).rejects.toMatchObject({ status: 429 });
    const retry = result.current.run(request, options);
    expect(challenge).toHaveBeenCalledOnce();
    await retry;
  });
  expect(challenge.mock.calls).toEqual([[request, options.key], [request, options.key]]);
});
