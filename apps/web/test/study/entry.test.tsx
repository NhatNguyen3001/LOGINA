import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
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
  for (const answer of await screen.findAllByRole('radio', { name: /^Có$/ })) fireEvent.click(answer);
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  for (const checkbox of await screen.findAllByRole('checkbox')) fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole('button', { name: 'Tôi đồng ý tham gia' }));
  expect(await screen.findByRole('heading', { name: 'Nghiên cứu hiện không nhận thêm người tham gia' })).toBeVisible();
  expect(api.createSession).toHaveBeenCalledTimes(1);
});

async function openConsent(api: ReturnType<typeof createFakeStudyApi>) {
  await studyI18nReady;
  const client = new QueryClient();
  const router = createStudyRouter({ history: createMemoryHistory({ initialEntries: ['/study'] }) });
  const wrap = (children: ReactNode) => <QueryClientProvider client={client}><StudyApiProvider api={api}><StudyEntryProvider>{children}</StudyEntryProvider></StudyApiProvider></QueryClientProvider>;
  render(wrap(<RouterProvider router={router} />));
  for (const answer of await screen.findAllByRole('radio', { name: /^Có$/ })) fireEvent.click(answer);
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  for (const checkbox of await screen.findAllByRole('checkbox')) fireEvent.click(checkbox);
  expect(screen.getByRole('button', { name: 'Tôi đồng ý tham gia' })).toBeEnabled();
  return { client, router };
}

it('F-03.4 new consent wording clears the ticks and says so', async () => {
  const api = createFakeStudyApi();
  const { client } = await openConsent(api);
  const forms = await api.getForms();
  const [first, ...rest] = forms.formA.statements;
  vi.spyOn(api, 'getForms').mockResolvedValue({ ...forms, formA: { ...forms.formA, version: 'form-a-new', statements: [{ ...first!, text: 'Nội dung mới' }, ...rest] } });
  await act(() => client.invalidateQueries({ queryKey: ['study', 'forms'] }));
  expect(await screen.findByText(/Nội dung mới/)).toBeVisible();
  for (const checkbox of screen.getAllByRole('checkbox')) expect(checkbox).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Tôi đồng ý tham gia' })).toBeDisabled();
  expect(screen.getByText(/Phiếu đồng ý đã thay đổi/)).toBeVisible();
});

it('F-03.4 a new information sheet is shown before consent can refer to it', async () => {
  const api = createFakeStudyApi();
  const create = vi.spyOn(api, 'createSession');
  const { client, router } = await openConsent(api);
  const information = await api.getInformation();
  vi.spyOn(api, 'getInformation').mockResolvedValue({ ...information, informationVersion: 'info-new', body: 'Thông tin mới' });
  await act(() => client.invalidateQueries({ queryKey: ['study', 'information'] }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/study'));
  expect(await screen.findByText('Thông tin mới')).toBeVisible();
  expect(screen.getByText(/Trang đã được cập nhật/)).toBeVisible();
  for (const answer of await screen.findAllByRole('radio', { name: /^Có$/ })) fireEvent.click(answer);
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  for (const checkbox of await screen.findAllByRole('checkbox')) fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole('button', { name: 'Tôi đồng ý tham gia' }));
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(create.mock.calls[0]![0]).toMatchObject({ informationVersion: 'info-new', eligibility: { isAdult: true, isUniversityStudent: true } });
});
