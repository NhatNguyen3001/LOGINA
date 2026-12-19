import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { studyExamples as ex } from '@logina/contracts/examples';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { useStudyAction } from '@/features/study/api/actions';
import { createFakeStudyApi } from '@/features/study/api/fake';
import { redirectForStudy } from '@/features/study/api/guard';
import { StudyApiProvider } from '@/features/study/api/provider';
import { useStudySession } from '@/features/study/api/session';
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
