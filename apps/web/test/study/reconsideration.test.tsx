import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { studyExamples as ex } from '@logina/contracts/examples';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import { createFakeStudyApi } from '@/features/study/api/fake';
import { StudyApiProvider } from '@/features/study/api/provider';
import { StudyApiError } from '@/features/study/api/study-api';
import { studyI18nReady } from '@/features/study/i18n';
import { PendingScreen, ReconsiderationScreen } from '@/features/study/screens/task';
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

it('F-06.5 renders both feedback variants in the same neutral panel and keeps pending neutral', async () => {
  await studyI18nReady;
  const variants = ['Hãy đọc lại bảng.', 'Hãy cân nhắc tháng 6.'];
  const options = [{ id: 'a', label: 'Tháng 6' }, { id: 'b', label: 'Tháng 7' }];
  const pending = render(<PendingScreen prompt="Câu hỏi" answer="Tháng 6" />);
  expect(pending.container.innerHTML).not.toMatch(/condition|correctness|text-green|text-red|answerKey/);
  pending.unmount();
  const markup = variants.map((feedback) => {
    const view = render(<ReconsiderationScreen kind="Q1" prompt="Câu hỏi" feedback={feedback} options={options} initialChoice="a" />);
    expect(view.container.innerHTML).not.toMatch(/condition|correctness|text-green|text-red|answerKey/);
    const panel = view.container.querySelector('.study-feedback')!;
    expect(panel).toHaveTextContent(feedback);
    const html = panel.outerHTML.replace(feedback, '');
    view.unmount();
    return html;
  });
  expect(markup[0]).toBe(markup[1]);
});
