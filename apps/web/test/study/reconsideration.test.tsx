import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { studyExamples as ex } from '@logina/contracts/examples';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import { createFakeStudyApi } from '@/features/study/api/fake';
import { StudyApiProvider } from '@/features/study/api/provider';
import { StudyApiError } from '@/features/study/api/study-api';
import { studyI18nReady } from '@/features/study/i18n';
import { ChallengePending } from '@/features/study/task/challenge';

it('F-06.1 F-06.2 starts only on pending mount, once in Strict Mode, and retries with the same key', async () => {
  await studyI18nReady;
  const api = createFakeStudyApi();
  const request = vi.spyOn(api, 'challenge').mockRejectedValue(new StudyApiError(503, { code: 'TEMPORARY_UNAVAILABLE', message: '', retryable: true }));
  expect(request).not.toHaveBeenCalled();
  render(<StrictMode><QueryClientProvider client={new QueryClient()}><StudyApiProvider api={api}>
    <ChallengePending question={ex.challengePending.question} busy={false} onSkip={() => {}} />
  </StudyApiProvider></QueryClientProvider></StrictMode>);
  fireEvent.click(await screen.findByRole('button', { name: 'Thử lại' }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request.mock.calls[0]).toEqual(request.mock.calls[1]);
  expect(request.mock.calls[0]?.[0]).toEqual({ attemptId: ex.challengePending.question.attemptId });
  expect(screen.queryByRole('button', { name: 'Bỏ qua câu này' })).not.toBeInTheDocument();
});
