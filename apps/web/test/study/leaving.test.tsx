import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.restoreAllMocks(); });

async function openTask() {
  // The app keeps edits per attempt, and the fake gives every session the same attempt. Start each test as a new page.
  vi.resetModules();
  const { createFakeStudyApi } = await import('@/features/study/api/fake');
  const { StudyApiProvider } = await import('@/features/study/api/provider');
  const { StudyApiError } = await import('@/features/study/api/study-api');
  const { studyConfig } = await import('@/features/study/config');
  const { studyI18nReady } = await import('@/features/study/i18n');
  const { createStudyRouter } = await import('@/features/study/router');
  studyConfig.draftGiveUpMs = 50;
  await studyI18nReady;
  const api = createFakeStudyApi();
  const { studyId, studyVersion, informationVersion } = await api.getInformation();
  const { formA } = await api.getForms();
  const { session } = await api.createSession({
    studyId, studyVersion, informationVersion, eligibility: { isAdult: true, isUniversityStudent: true },
    consent: { consentVersion: formA.version, decision: 'ACCEPTED', acknowledgements: Object.fromEntries(formA.statements.map(({ id }) => [id, true])) },
  }, 'create');
  await api.start({ baseVersion: session.stateVersion, codeSavedConfirmed: true }, 'start');
  const router = createStudyRouter({ history: createMemoryHistory({ initialEntries: ['/study/task'] }) });
  render(<QueryClientProvider client={new QueryClient()}><StudyApiProvider api={api}><RouterProvider router={router} /></StudyApiProvider></QueryClientProvider>);
  const option = (await screen.findAllByRole('radio'))[0]!;
  await waitFor(() => expect(option).toBeEnabled());
  const unavailable = () => new StudyApiError(503, { code: 'TEMPORARY_UNAVAILABLE', message: '', retryable: true });
  const unauthenticated = () => new StudyApiError(401, { code: 'UNAUTHENTICATED', message: '', retryable: false });
  return { api, router, option, unavailable, unauthenticated };
}

it.each([
  ['pause', '/study/paused'],
  ['exit', '/study/debrief'],
] as const)('F-08.3 %s still works while saving the draft keeps failing', async (action, path) => {
  const { api, router, option, unavailable } = await openTask();
  const save = vi.spyOn(api, 'saveDraft').mockRejectedValue(unavailable());
  fireEvent.click(option);
  if (action === 'pause') fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }));
  else {
    fireEvent.click(screen.getByRole('button', { name: 'Thoát' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Thoát' }));
  }
  await waitFor(() => expect(router.state.location.pathname).toBe(path));
  expect(save).toHaveBeenCalledOnce();
  if (action === 'exit') return;
  save.mockRestore();
  const saveAgain = vi.spyOn(api, 'saveDraft');
  fireEvent.click(await screen.findByRole('button', { name: 'Tiếp tục làm bài' }));
  await waitFor(() => expect(screen.getAllByRole('radio')[0]).toBeChecked());
  await waitFor(() => expect(saveAgain).toHaveBeenCalledOnce());
});

it('F-08.3 pause during a network failure waits until the answer is saved', async () => {
  const { api, router, option } = await openTask();
  const order: string[] = [];
  const { saveDraft, pause } = api;
  vi.spyOn(api, 'saveDraft').mockRejectedValueOnce(new TypeError('offline')).mockImplementation((...args) => { order.push('save'); return saveDraft(...args); });
  vi.spyOn(api, 'pause').mockImplementation((...args) => { order.push('pause'); return pause(...args); });
  fireEvent.click(option);
  fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/study/paused'), { timeout: 4000 });
  expect(order).toEqual(['save', 'pause']);
});

it('F-08.7 a draft save that finds the sign-in lost shows the notice without a button press', async () => {
  const { api, option, unauthenticated } = await openTask();
  vi.spyOn(api, 'saveDraft').mockRejectedValue(unauthenticated());
  fireEvent.click(option);
  expect(await screen.findByRole('heading', { name: /Không tìm thấy phiên làm bài/ }, { timeout: 4000 })).toBeVisible();
  expect(screen.queryByRole('radio')).toBeNull();
});

it('F-08.7 an evaluation save that finds the sign-in lost shows the notice without a button press', async () => {
  const { api, router, option, unauthenticated } = await openTask();
  fireEvent.click(option);
  fireEvent.click(screen.getAllByRole('radio').at(-1)!);
  fireEvent.click(screen.getByRole('button', { name: 'Chốt câu trả lời' }));
  const send = await screen.findByRole('button', { name: 'Gửi câu trả lời cuối cùng' }, { timeout: 5000 });
  fireEvent.click(screen.getAllByRole('radio').at(-1)!);
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
  await waitFor(() => expect(router.state.location.pathname).toBe('/study/evaluation'), { timeout: 4000 });
  const intent = (await screen.findAllByRole('radio'))[0]!;
  await waitFor(() => expect(intent).toBeEnabled());
  vi.spyOn(api, 'saveEvaluationDraft').mockRejectedValue(unauthenticated());
  fireEvent.click(intent);
  expect(await screen.findByRole('heading', { name: /Không tìm thấy phiên làm bài/ }, { timeout: 4000 })).toBeVisible();
}, 15_000);

it('F-08.6 a Lock that is still waiting is not sent after the participant leaves the question', async () => {
  const { api, router, option, unavailable } = await openTask();
  const lock = vi.spyOn(api, 'lock');
  const save = vi.spyOn(api, 'saveDraft').mockRejectedValue(unavailable());
  fireEvent.click(option);
  fireEvent.click(screen.getAllByRole('radio').at(-1)!);
  fireEvent.click(screen.getByRole('button', { name: 'Chốt câu trả lời' }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  save.mockRestore();
  await act(() => router.navigate({ to: '/study/about' }));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(lock).not.toHaveBeenCalled();
});

it('F-05.4 an edit made just before the page is hidden or left is saved at once', async () => {
  const { api, router, option } = await openTask();
  const save = vi.spyOn(api, 'saveDraft');
  fireEvent.click(option);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  await act(async () => { fireEvent(document, new Event('visibilitychange')); });
  expect(save).toHaveBeenCalledOnce();
  fireEvent.click(screen.getAllByRole('radio')[1]!);
  await act(() => router.navigate({ to: '/study/about' }));
  expect(save).toHaveBeenCalledTimes(2);
});

it('F-05.4 coming straight back shows the saved draft and not the copy from the first visit', async () => {
  const { api, router, option } = await openTask();
  const save = vi.spyOn(api, 'saveDraft');
  fireEvent.click(option);
  await waitFor(() => expect(save).toHaveBeenCalledOnce(), { timeout: 2000 });
  // The old copy is dropped by a timer. Hold timers back so that the return comes first.
  const held: (() => void)[] = [];
  const later = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void) => { held.push(run); return 0; }) as never);
  await act(() => router.navigate({ to: '/study/about' }));
  await act(() => router.navigate({ to: '/study/task' }));
  later.mockRestore();
  await act(async () => { for (const run of held) run(); });
  expect((await screen.findAllByRole('radio'))[0]).toBeChecked();
});

it('F-08.8 the lock button keeps focus, says it is busy and ignores a second press while the answer is sent', async () => {
  const { api, option } = await openTask();
  let refuse!: (error: Error) => void;
  const lock = vi.spyOn(api, 'lock').mockImplementation(() => new Promise((_resolve, reject) => { refuse = reject; }));
  fireEvent.click(option);
  fireEvent.click(screen.getByRole('radio', { name: /Không chắc lắm/ }));
  const send = screen.getByRole('button', { name: 'Chốt câu trả lời' });
  send.focus();
  fireEvent.click(send);
  await waitFor(() => expect(lock).toHaveBeenCalledOnce());
  expect(send).toHaveAttribute('aria-busy', 'true');
  expect(send).toHaveFocus();
  expect(option).toBeDisabled();
  fireEvent.click(send);
  await act(async () => { refuse(new Error('refused')); });
  await waitFor(() => expect(send).not.toHaveAttribute('aria-busy'));
  expect(send).toHaveFocus();
  expect(lock).toHaveBeenCalledOnce();
});

it('F-08.8 the lock button is not busy when the page is only being paused', async () => {
  const { api, option } = await openTask();
  vi.spyOn(api, 'pause').mockImplementation(() => new Promise(() => {}));
  fireEvent.click(option);
  fireEvent.click(screen.getByRole('radio', { name: /Không chắc lắm/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }));
  const send = screen.getByRole('button', { name: 'Chốt câu trả lời' });
  await waitFor(() => expect(send).toBeDisabled());
  expect(send).not.toHaveAttribute('aria-busy');
});
