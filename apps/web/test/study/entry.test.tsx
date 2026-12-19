import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createFakeStudyApi } from '@/features/study/api/fake';
import { StudyEntryProvider } from '@/features/study/api/guard';
import { StudyApiProvider } from '@/features/study/api/provider';
import { StudyApiError } from '@/features/study/api/study-api';
import { studyI18nReady } from '@/features/study/i18n';
import { createStudyRouter } from '@/features/study/router';

it('F-03.7 shows the closed state when collection closes between landing and Form A', async () => {
  await studyI18nReady;
  const api = createFakeStudyApi();
  vi.spyOn(api, 'createSession').mockRejectedValue(new StudyApiError(403, { code: 'COLLECTION_CLOSED', message: '', retryable: false }));
  const router = createStudyRouter({ history: createMemoryHistory({ initialEntries: ['/study'] }) });
  render(<QueryClientProvider client={new QueryClient()}><StudyApiProvider api={api}><StudyEntryProvider>
    <RouterProvider router={router} />
  </StudyEntryProvider></StudyApiProvider></QueryClientProvider>);
  for (const answer of await screen.findAllByRole('radio', { name: 'Có', exact: true })) fireEvent.click(answer);
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  for (const checkbox of await screen.findAllByRole('checkbox')) fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole('button', { name: 'Tôi đồng ý tham gia' }));
  expect(await screen.findByRole('heading', { name: 'Nghiên cứu hiện không nhận thêm người tham gia' })).toBeVisible();
  expect(api.createSession).toHaveBeenCalledTimes(1);
});
