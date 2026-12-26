import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { studyExamples as ex } from '@logina/contracts/examples';
import { expect, it, vi } from 'vitest';
import { createFakeStudyApi } from '@/features/study/api/fake';
import { StudyEntryProvider } from '@/features/study/api/guard';
import { StudyApiProvider } from '@/features/study/api/provider';
import { studyI18nReady } from '@/features/study/i18n';
import { createStudyRouter } from '@/features/study/router';

async function mount(path: string, api = createFakeStudyApi()) {
  await studyI18nReady;
  const router = createStudyRouter({ history: createMemoryHistory({ initialEntries: [path] }) });
  return render(<QueryClientProvider client={new QueryClient()}><StudyApiProvider api={api}><StudyEntryProvider>
    <RouterProvider router={router} />
  </StudyEntryProvider></StudyApiProvider></QueryClientProvider>);
}

it('F-09.1 F-09.2 shows expired debrief and maps all answer formats', async () => {
  const api = createFakeStudyApi();
  const session = ex.expired.session;
  const base = ex.debrief.debrief.items[0]!;
  vi.spyOn(api, 'getSession').mockResolvedValue({ session });
  vi.spyOn(api, 'getDebrief').mockResolvedValue({ session, debrief: { ...ex.debrief.debrief, items: [
    base,
    { ...base, attemptId: ex.taskQ4Initial.question.attemptId, questionIndex: 2, questionText: 'Thứ tự',
      correctAnswer: { type: 'Q4', placements: ['Thu gom', 'Phân loại', 'Rửa', 'Tái chế'].map((cardText, index) =>
        ({ slotId: String(index), slotText: 'Bước ' + (index + 1), cardId: String(index), cardText })) } },
    { ...base, attemptId: ex.taskQ5Initial.question.attemptId, questionIndex: 3, questionText: 'Điền chỗ trống',
      correctAnswer: { type: 'Q5', blanks: [{ blankId: 'a', label: 'Thủ phủ', acceptedText: 'Thành Mẫu' }] } },
  ] } });
  await mount('/study/debrief', api);
  expect(await screen.findByText(/Đã hết thời gian làm bài/)).toBeVisible();
  expect(await screen.findAllByRole('article')).toHaveLength(3);
  expect(screen.getByText('Thu gom')).toBeVisible();
  expect(screen.getByText('Thành Mẫu')).toBeVisible();
});

it('F-09.4 withdraws code and completion requests for a blocked session', async () => {
  const api = createFakeStudyApi();
  vi.spyOn(api, 'getSession').mockResolvedValue(ex.blocked);
  const completion = vi.spyOn(api, 'getCompletion');
  const code = vi.spyOn(api, 'getCode');
  await mount('/study/task', api);
  expect(await screen.findByText('Dữ liệu của phiên này đã được rút theo yêu cầu.')).toBeVisible();
  expect(completion).not.toHaveBeenCalled();
  expect(code).not.toHaveBeenCalled();
});

it.each(['ACCEPTED', 'DECLINED'] as const)('F-09.3 submits %s against the session-pinned Form B', async (decision) => {
  const session = { ...ex.formBDeclined.session, stage: 'FINAL_CONSENT', formB: 'PENDING' } as const;
  const formB = {
    ...ex.forms.formB,
    title: 'Phiếu đồng ý được ghim cho phiên',
    version: 'synthetic-pinned-form-b',
    statements: [{ id: 'pinned-ack', text: 'Xác nhận của phiên', required: true }],
  };
  const api = { ...createFakeStudyApi(), getFinalForm: vi.fn(async () => ({ session, formB })) };
  vi.spyOn(api, 'getSession').mockResolvedValue({ session });
  const activeForms = vi.spyOn(api, 'getForms');
  const submit = vi.spyOn(api, 'finalConsent').mockResolvedValue({ session });
  await mount('/study/final-consent', api);
  expect(await screen.findByRole('heading', { name: formB.title })).toBeVisible();
  const accept = screen.getByRole('button', { name: /Tôi đồng ý cho phép/ });
  expect(accept).toBeDisabled();
  if (decision === 'ACCEPTED') {
    fireEvent.click(screen.getByRole('checkbox', { name: /Xác nhận của phiên/ }));
    fireEvent.click(accept);
  } else {
    fireEvent.click(screen.getByRole('button', { name: 'Tôi không đồng ý' }));
  }
  await waitFor(() => expect(submit).toHaveBeenCalledWith({
    baseVersion: session.stateVersion,
    consentVersion: formB.version,
    decision,
    acknowledgements: decision === 'ACCEPTED' ? { 'pinned-ack': true } : {},
  }, expect.any(String)));
  expect(api.getFinalForm).toHaveBeenCalledOnce();
  expect(activeForms).not.toHaveBeenCalled();
});

it.each(['/study/about', '/privacy'])('F-09.5 %s works without loading a session', async (path) => {
  const api = createFakeStudyApi();
  const session = vi.spyOn(api, 'getSession');
  const about = vi.spyOn(api, 'getAbout');
  await mount(path, api);
  expect(await screen.findByRole('heading', { level: 1 })).toBeVisible();
  expect(session).not.toHaveBeenCalled();
  expect(about).toHaveBeenCalledTimes(path === '/study/about' ? 1 : 0);
});
