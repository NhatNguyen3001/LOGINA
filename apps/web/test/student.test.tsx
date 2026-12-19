import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { MeDTO, StudentTaskDTO } from '@logina/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskRunner } from '@/features/student/TaskRunner';
import { Q2Editor, Q3Editor, Q4Editor, Q5Editor, describeChange, isComplete, missingKey } from '@/features/student/editors';
import { createTrace } from '@/features/student/use-task-trace';
import { ResultDetail, ResultSet } from '@/features/student/ResultSet';
import * as api from '@/lib/api';
import { renderWithI18n } from './utils';

const navigate = vi.fn();
const params = { id: 'att1', slot: 'Q1' };
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  useNavigate: () => navigate,
  useParams: () => params,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<object>()),
  getStudentTask: vi.fn(),
  getMyAssignments: vi.fn(async () => ({ assignments: [{ attemptId: 'att1', lessonTitle: 'Lesson 8', assignmentId: 'a', teacherName: 'x', status: 'IN_PROGRESS' }] })),
  saveDraft: vi.fn(async () => ({ ok: true })),
  lockTask: vi.fn(),
  getChallenge: vi.fn(),
  submitTask: vi.fn(),
  getFeedback: vi.fn(),
  getMe: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ ensureSession: vi.fn(async () => {}), idToken: vi.fn(async () => 't'), renewSession: vi.fn(async () => {}) }));

const q1 = (over: Partial<StudentTaskDTO> = {}) =>
  ({
    slot: 'Q1',
    submittedSlots: [],
    phase: 'REASON',
    stem: 'Which statement?',
    draftArtifact: null,
    answers: [{ id: 'a1', text: 'First statement' }, { id: 'a2', text: 'Second statement' }],
    evidence: [{ id: 'e1', text: 'Card one' }, { id: 'e2', text: 'Card two' }],
    ...over,
  }) as StudentTaskDTO;

const locked = { deliveryId: 'd', message: 'Look at the figures again.', lockedSummary: { answerText: 'First statement', evidenceText: 'Card one', confidence: 7 } };
const lockedTask = () => q1({ phase: 'CHALLENGED', initialArtifact: { slot: 'Q1', answerId: 'a1', evidenceId: 'e1' }, initialConfidence: 7 });
const me = { uid: 'u', role: 'demo', displayName: 'x', schoolId: 's', classIds: [], uiLocale: 'en', demoMenu: true, consentRequired: false, researchEnabled: true, currentConsentVersion: 'v' } as unknown as MeDTO;

const render = (ui: React.ReactElement) =>
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

const choose = (name: string) => fireEvent.click(screen.getByRole('radio', { name: new RegExp(name) }));

const lockedAnswer = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'See your locked answer' }));
  return within(document.querySelector<HTMLElement>('.ans')!);
};

beforeEach(() => {
  vi.clearAllMocks();
  params.slot = 'Q1';
  vi.mocked(api.getMe).mockResolvedValue(me);
  vi.mocked(api.getChallenge).mockResolvedValue(locked);
});

describe('Q1 flow', () => {
  it('Continue is enabled only with one answer and one card', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    await render(<TaskRunner />);
    const next = await screen.findByRole('button', { name: 'Continue →' });
    expect(next).toBeDisabled();
    choose('First statement');
    expect(next).toBeDisabled();
    choose('Card one');
    await waitFor(() => expect(next).toBeEnabled(), { timeout: 2000 });
  });

  it('Continue waits until the answer is saved', async () => {
    let finish: (value: { ok: true }) => void = () => {};
    vi.mocked(api.saveDraft).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ draftArtifact: { slot: 'Q1', answerId: 'a1' } }));
    await render(<TaskRunner />);
    const next = await screen.findByRole('button', { name: 'Continue →' });
    choose('Card one');
    expect(next).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('Saving…')).toBeInTheDocument();
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled(), { timeout: 2000 });
    expect(next).toHaveAttribute('aria-disabled', 'true');
    finish({ ok: true });
    await waitFor(() => expect(next).not.toHaveAttribute('aria-disabled'));
    expect(screen.getByText('Saved')).toBeInTheDocument();
    vi.mocked(api.saveDraft).mockImplementation(async () => ({ ok: true }));
  });

  it('while the answer saves, Continue stays in the tab order, says it is busy, and does nothing yet', async () => {
    let finish: (value: { ok: true }) => void = () => {};
    vi.mocked(api.saveDraft).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ draftArtifact: { slot: 'Q1', answerId: 'a1' } }));
    await render(<TaskRunner />);
    const next = await screen.findByRole('button', { name: 'Continue →' });
    choose('Card one');
    expect(next).not.toBeDisabled();
    expect(next).toHaveAttribute('aria-busy', 'true');
    next.focus();
    expect(next).toHaveFocus();
    fireEvent.click(next);
    expect(screen.queryByRole('button', { name: 'Lock in answer' })).toBeNull();
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled(), { timeout: 2000 });
    finish({ ok: true });
    await waitFor(() => expect(next).not.toHaveAttribute('aria-disabled'));
    fireEvent.click(next);
    expect(screen.getByRole('button', { name: 'Lock in answer' })).toBeInTheDocument();
    vi.mocked(api.saveDraft).mockImplementation(async () => ({ ok: true }));
  });

  it('a failed save keeps Continue off and offers Try again', async () => {
    vi.mocked(api.saveDraft).mockRejectedValueOnce(new api.ApiError(409, 'ALREADY_LOCKED'));
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ draftArtifact: { slot: 'Q1', answerId: 'a1' } }));
    await render(<TaskRunner />);
    const next = await screen.findByRole('button', { name: 'Continue →' });
    choose('Card one');
    expect(await screen.findByText("Couldn't save your answer.", {}, { timeout: 2000 })).toBeInTheDocument();
    expect(next).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(next).not.toHaveAttribute('aria-disabled'));
    expect(api.saveDraft).toHaveBeenCalledTimes(2);
  });

  it('a disabled Continue says what is still missing', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    await render(<TaskRunner />);
    expect(await screen.findByText('Choose a statement to continue.')).toBeInTheDocument();
    choose('First statement');
    expect(screen.getByText('Choose an evidence card to continue.')).toBeInTheDocument();
    choose('Card one');
    expect(screen.queryByText(/to continue\.$/)).toBeNull();
  });

  it('the top bar names the lesson, not the list of lessons', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    await render(<TaskRunner />);
    expect(await screen.findByText('Lesson 8')).toBeInTheDocument();
  });

  it('the steps sit in the current task and follow the student', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ draftArtifact: { slot: 'Q1', answerId: 'a1', evidenceId: 'e1' } }));
    const { container } = await render(<TaskRunner />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue →' }));
    const current = container.querySelector('.sb-mini > li[aria-current="step"]')!;
    expect(current.querySelector('.stepname')).toHaveTextContent('Lock it in');
    expect(container.querySelectorAll('.sb-dots')).toHaveLength(1);
  });

  it('progress marks only tasks really submitted as done', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ submittedSlots: ['Q3'] }));
    const { container } = await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Continue →' });
    expect([...container.querySelectorAll('.sb-mini > li')].map((step) => step.className)).toEqual(['on', '', 'done', '', '']);
  });

  it('there is no left panel: the lesson name and the tracker sit in the top bar', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    const { container } = await render(<TaskRunner />);
    const bar = container.querySelector('header.sb-top') as HTMLElement;
    expect(await within(bar).findByText('Lesson 8')).toBeInTheDocument();
    expect(bar.querySelector('.sb-mini')).not.toBeNull();
    expect(container.querySelector('aside')).toBeNull();
  });

  it('the More menu offers the runs, starting again and the teacher side', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Continue →' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'More' }), { key: 'Enter' });
    expect(await screen.findByRole('menuitem', { name: 'My runs' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Start this run again' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Open teacher view/ })).toBeInTheDocument();
  });

  it('starting again asks first, and Cancel leaves the page usable with focus back on More', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Continue →' });
    const more = screen.getByRole('button', { name: 'More' });
    fireEvent.keyDown(more, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Start this run again' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Start over?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(document.body.style.pointerEvents).not.toBe('none'));
    await waitFor(() => expect(more).toHaveFocus());
  });

  it('the student sees when a draft is saved and when it is not', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Continue →' });
    choose('First statement');
    expect(await screen.findByText('Saved', {}, { timeout: 2000 })).toBeInTheDocument();
    vi.mocked(api.saveDraft).mockRejectedValueOnce(new api.ApiError(409, 'ALREADY_LOCKED'));
    choose('Second statement');
    expect(await screen.findByText("Couldn't save your answer.", {}, { timeout: 2000 })).toBeInTheDocument();
  });

  it('a refused draft is not sent again', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    vi.mocked(api.saveDraft).mockRejectedValue(new api.ApiError(409, 'ALREADY_LOCKED'));
    await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Continue →' });
    choose('First statement');
    await screen.findByText("Couldn't save your answer.", {}, { timeout: 2000 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.saveDraft).toHaveBeenCalledTimes(1);
    vi.mocked(api.saveDraft).mockResolvedValue({ ok: true });
  });

  it('opening a page does not save it again', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ draftArtifact: { slot: 'Q1', answerId: 'a1' } }));
    await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Continue →' });
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it('a draft autosaves after a change', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Continue →' });
    choose('First statement');
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledWith('att1', 'Q1', { draftArtifact: { slot: 'Q1', answerId: 'a1' } }), { timeout: 2000 });
  });

  it('an answer chosen just before leaving the page is still saved', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    const { unmount } = await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Continue →' });
    choose('First statement');
    expect(api.saveDraft).not.toHaveBeenCalled();
    unmount();
    expect(api.saveDraft).toHaveBeenCalledWith('att1', 'Q1', { draftArtifact: { slot: 'Q1', answerId: 'a1' } });
  });

  it('an answer chosen just before a reload is sent as the page goes, once', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    const { unmount } = await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Continue →' });
    choose('First statement');
    window.dispatchEvent(new Event('pagehide'));
    expect(api.saveDraft).toHaveBeenCalledWith('att1', 'Q1', { draftArtifact: { slot: 'Q1', answerId: 'a1' } });
    unmount();
    expect(api.saveDraft).toHaveBeenCalledTimes(1);
  });

  it('Lock starts ready at 5 and sends one request on double click', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ draftArtifact: { slot: 'Q1', answerId: 'a1', evidenceId: 'e1' } }));
    vi.mocked(api.lockTask).mockImplementation(() => new Promise(() => {}));
    await render(<TaskRunner />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue →' }));
    const lock = screen.getByRole('button', { name: 'Lock in answer' });
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '5');
    fireEvent.click(lock);
    fireEvent.click(lock);
    await waitFor(() => expect(api.lockTask).toHaveBeenCalled());
    expect(api.lockTask).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.lockTask).mock.calls[0]![2]).toMatchObject({ initialConfidence: 5 });
  });

  it('F-S9 a reload after lock shows the same answer and prompt with no second lock', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(lockedTask());
    await render(<TaskRunner />);
    expect(await screen.findByText('Look at the figures again.')).toBeInTheDocument();
    expect(screen.getByText('First statement')).toBeInTheDocument();
    expect(api.lockTask).not.toHaveBeenCalled();
  });

  it('the prompt sits on the task, with the first answer and first confidence in place', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(lockedTask());
    await render(<TaskRunner />);
    expect(await screen.findByText('Your answer is unchanged. This will be recorded as Keep.')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /First statement/ })).toBeChecked();
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '7');
    expect(document.querySelectorAll('[data-slot="slider-thumb"]')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Keep my answer' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Back to your first answer' })).toBeDisabled();
  });

  it('a first answer locked on the old 0 to 100 scale starts the final slider at the same point out of 10', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ phase: 'CHALLENGED', initialArtifact: { slot: 'Q1', answerId: 'a1', evidenceId: 'e1' }, initialConfidence: 70 }));
    vi.mocked(api.submitTask).mockResolvedValue({ slot: 'Q1', recordedChoice: 'KEEP', nextSlot: 'Q2', attemptStatus: 'IN_PROGRESS' });
    await render(<TaskRunner />);
    fireEvent.click(await screen.findByRole('button', { name: 'Submit Q1' }));
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '7');
    await waitFor(() => expect(api.submitTask).toHaveBeenCalled());
    expect(vi.mocked(api.submitTask).mock.calls[0]![2]).toMatchObject({ finalConfidence: 7 });
  });

  it('F-S5 an unchanged answer submits as Keep, with no first change', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(lockedTask());
    vi.mocked(api.submitTask).mockResolvedValue({ slot: 'Q1', recordedChoice: 'KEEP', nextSlot: 'Q2', attemptStatus: 'IN_PROGRESS' });
    await render(<TaskRunner />);
    fireEvent.click(await screen.findByRole('button', { name: 'Submit Q1' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/s/attempts/$id/$slot', params: { id: 'att1', slot: 'Q2' } }));
    const sent = vi.mocked(api.submitTask).mock.calls[0]?.[2];
    expect(sent).toMatchObject({ choice: 'KEEP', finalArtifact: { answerId: 'a1', evidenceId: 'e1' }, finalConfidence: 7 });
    expect(sent).not.toHaveProperty('secondsToFirstChange');
  });

  it('S4 a changed answer submits as Revise and marks the first answer', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(lockedTask());
    vi.mocked(api.submitTask).mockResolvedValue({ slot: 'Q1', recordedChoice: 'REVISE', nextSlot: 'Q2', attemptStatus: 'IN_PROGRESS' });
    await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Submit Q1' });
    choose('Second statement');
    expect(screen.getByText('You changed your answer. This will be recorded as Revise.')).toBeInTheDocument();
    expect(screen.getByText('Your first answer')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Submit Q1' }));
    await waitFor(() => expect(api.submitTask).toHaveBeenCalled());
    expect(vi.mocked(api.submitTask).mock.calls[0]?.[2]).toMatchObject({ choice: 'REVISE', secondsToFirstChange: expect.any(Number) });
  });

  it('going back to the first answer says Keep again, and still reports the first change', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(lockedTask());
    vi.mocked(api.submitTask).mockResolvedValue({ slot: 'Q1', recordedChoice: 'KEEP', nextSlot: 'Q2', attemptStatus: 'IN_PROGRESS' });
    await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Submit Q1' });
    choose('Second statement');
    fireEvent.click(screen.getByRole('button', { name: 'Back to your first answer' }));
    expect(screen.getByText('Your answer is unchanged. This will be recorded as Keep.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Submit Q1' }));
    await waitFor(() => expect(api.submitTask).toHaveBeenCalled());
    expect(vi.mocked(api.submitTask).mock.calls[0]?.[2]).toMatchObject({ choice: 'KEEP', secondsToFirstChange: expect.any(Number) });
  });

  it('Continue and Back move focus to the heading of the step that comes up', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ draftArtifact: { slot: 'Q1', answerId: 'a1', evidenceId: 'e1' } }));
    await render(<TaskRunner />);
    const next = await screen.findByRole('button', { name: 'Continue →' });
    next.focus();
    fireEvent.click(next);
    expect(screen.getByRole('heading', { level: 1, name: 'How sure are you about your answer?' })).toHaveFocus();
    const back = screen.getByRole('button', { name: '← Back' });
    back.focus();
    fireEvent.click(back);
    expect(screen.getByRole('heading', { level: 1, name: 'Which statement?' })).toHaveFocus();
  });

  it('Lock in and Submit stay focusable while their request is on its way', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ draftArtifact: { slot: 'Q1', answerId: 'a1', evidenceId: 'e1' } }));
    vi.mocked(api.lockTask).mockImplementation(() => new Promise(() => {}));
    const { unmount } = await render(<TaskRunner />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue →' }));
    const lock = screen.getByRole('button', { name: 'Lock in answer' });
    fireEvent.click(lock);
    await waitFor(() => expect(lock).toHaveAttribute('aria-disabled', 'true'));
    expect(lock).not.toBeDisabled();
    unmount();

    vi.mocked(api.getStudentTask).mockResolvedValue(lockedTask());
    vi.mocked(api.submitTask).mockImplementation(() => new Promise(() => {}));
    await render(<TaskRunner />);
    const submit = await screen.findByRole('button', { name: 'Submit Q1' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(submit).toHaveAttribute('aria-disabled', 'true'));
    expect(submit).not.toBeDisabled();
    expect(api.submitTask).toHaveBeenCalledTimes(1);
  });

  it('after Submit the next task opens with its heading focused', async () => {
    vi.mocked(api.getStudentTask).mockImplementation(async (_, slot) => (slot === 'Q1' ? lockedTask() : ({ slot: 'Q2', phase: 'REASON', submittedSlots: ['Q1'], stem: 'Rank the cards', draftArtifact: null, taskBody: { cards: [{ cardId: 'K1', text: 'One' }, { cardId: 'K2', text: 'Two' }], basis: 'b' } } as StudentTaskDTO)));
    vi.mocked(api.submitTask).mockResolvedValue({ slot: 'Q1', recordedChoice: 'KEEP', nextSlot: 'Q2', attemptStatus: 'IN_PROGRESS' });
    const { rerender } = await render(<TaskRunner />);
    const submit = await screen.findByRole('button', { name: 'Submit Q1' });
    submit.focus();
    fireEvent.click(submit);
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    params.slot = 'Q2';
    rerender(<QueryClientProvider client={new QueryClient()}><TaskRunner /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Rank the cards' })).toHaveFocus());
  });

  it('the last task goes to results', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(lockedTask());
    vi.mocked(api.submitTask).mockResolvedValue({ slot: 'Q1', recordedChoice: 'KEEP', attemptStatus: 'COMPLETE' });
    await render(<TaskRunner />);
    fireEvent.click(await screen.findByRole('button', { name: 'Submit Q1' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/s/attempts/$id/results', params: { id: 'att1' } }));
  });

  it('a link that is gone says so and leads back to the lesson sets', async () => {
    vi.mocked(api.getStudentTask).mockRejectedValue(new api.ApiError(404, 'NOT_FOUND'));
    await render(<TaskRunner />);
    expect(await screen.findByRole('heading', { level: 1, name: 'This link is no longer available.' })).toBeInTheDocument();
    expect(screen.queryByText('This set was reset.')).toBeNull();
    expect(screen.getByRole('link', { name: 'Go to your lesson sets' })).toHaveAttribute('href', '/s/assignments');
  });
});

describe('Q2 to Q5', () => {
  const noop = () => {};

  it('Q2 ranking reorders with buttons, not drag only', async () => {
    const onChange = vi.fn();
    const body = { cards: [{ cardId: 'k1', text: 'One' }, { cardId: 'k2', text: 'Two' }], basis: 'b' };
    await render(<Q2Editor body={body} value={{ slot: 'Q2', orderedCardIds: ['k1', 'k2'] }} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move Two up' }));
    expect(onChange).toHaveBeenCalledWith({ slot: 'Q2', orderedCardIds: ['k2', 'k1'] });
  });

  const q3Body = {
    options: [{ optionId: 'o1', text: 'Plan A' }, { optionId: 'o2', text: 'Plan B' }],
    tradeOffs: [
      { tradeOffId: 't1', optionId: 'o1', text: 'Slower', reasons: [{ reasonId: 'r1', text: 'It needs more steps' }, { reasonId: 'r2', text: 'It is cursed' }] },
      { tradeOffId: 't2', optionId: 'o2', text: 'Dearer', reasons: [{ reasonId: 'r3', text: 'It uses more staff' }] },
    ],
  };

  it('Q3 needs a path, a cost and a reason', () => {
    const task = { slot: 'Q3', taskBody: q3Body } as unknown as StudentTaskDTO;
    expect(isComplete(task, { slot: 'Q3', judgmentOptionId: 'o1' })).toBe(false);
    expect(isComplete(task, { slot: 'Q3', judgmentOptionId: 'o1', tradeOffId: 't1' })).toBe(false);
    expect(isComplete(task, { slot: 'Q3', judgmentOptionId: 'o1', tradeOffId: 't1', reasonId: 'r1' })).toBe(true);
    expect(missingKey(task, { slot: 'Q3', judgmentOptionId: 'o1' })).toBe('student.need.tradeOff');
  });

  it('Q3 shows only the costs of the chosen path and the reasons of the chosen cost', async () => {
    await render(<Q3Editor body={q3Body} value={{ slot: 'Q3', judgmentOptionId: 'o1', tradeOffId: 't1' }} onChange={noop} />);
    expect(screen.getByRole('radio', { name: 'Slower' })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Dearer' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'It needs more steps' })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'It uses more staff' })).toBeNull();
  });

  it('Q3 asks for a path before showing costs', async () => {
    await render(<Q3Editor body={q3Body} value={{ slot: 'Q3' }} onChange={noop} />);
    expect(screen.getByText('Choose a path first.')).toBeInTheDocument();
    expect(screen.getByText('Choose what it gives up first.')).toBeInTheDocument();
  });

  it('changing the Q3 path clears the cost and the reason', async () => {
    const onChange = vi.fn();
    await render(<Q3Editor body={q3Body} value={{ slot: 'Q3', judgmentOptionId: 'o1', tradeOffId: 't1', reasonId: 'r1' }} onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: /Plan B/ }));
    expect(onChange).toHaveBeenCalledWith({ slot: 'Q3', judgmentOptionId: 'o2' });
  });

  it('changing the Q3 cost clears the reason', async () => {
    const onChange = vi.fn();
    const body = { ...q3Body, tradeOffs: [...q3Body.tradeOffs, { tradeOffId: 't3', optionId: 'o1', text: 'Riskier', reasons: [] }] };
    await render(<Q3Editor body={body} value={{ slot: 'Q3', judgmentOptionId: 'o1', tradeOffId: 't1', reasonId: 'r1' }} onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Riskier' }));
    expect(onChange).toHaveBeenCalledWith({ slot: 'Q3', judgmentOptionId: 'o1', tradeOffId: 't3' });
  });

  it('Think again on Q4 shows the finished sentence, not the blanks', async () => {
    const taskBody = { frame: 'The source shows [shown], but not [missing].', slots: [{ slotId: 'shown', label: 'Shows' }, { slotId: 'missing', label: 'Gap' }], cards: [{ cardId: 'c1', text: 'a fall' }, { cardId: 'c2', text: 'why' }, { cardId: 'c3', text: 'a rise' }] };
    const initialArtifact = { slot: 'Q4', placements: [{ slotId: 'shown', cardId: 'c1' }, { slotId: 'missing', cardId: 'c2' }] };
    vi.mocked(api.getStudentTask).mockResolvedValue({ slot: 'Q4', phase: 'CHALLENGED', stem: 'Reply', draftArtifact: null, taskBody, initialArtifact, initialConfidence: 7 } as unknown as StudentTaskDTO);
    await render(<TaskRunner />);
    const sentence = (await lockedAnswer()).getByText('a fall').closest('p')!;
    expect(sentence).toHaveTextContent('The source shows a fall, but not why.');
    expect(sentence.querySelectorAll('mark')).toHaveLength(2);
  });

  const q5Body = { instructions: 'Write.', maxCharsPerField: 120 as const, starters: [{ starterId: 's1', text: 'Jobs depend on...' }, { starterId: 's2', text: 'Staying gives up...' }] };

  it('Think again on Q5 lists each sentence with its answer', async () => {
    const initialArtifact = { slot: 'Q5', answers: [{ starterId: 's1', text: 'skills' }, { starterId: 's2', text: "I don't know how to answer", declared: 'DONT_KNOW' }] };
    vi.mocked(api.getStudentTask).mockResolvedValue({ slot: 'Q5', phase: 'CHALLENGED', stem: 'Finish', draftArtifact: null, taskBody: q5Body, initialArtifact, initialConfidence: 7 } as unknown as StudentTaskDTO);
    await render(<TaskRunner />);
    const locked = await lockedAnswer();
    expect(locked.getByText('Jobs depend on...')).toBeInTheDocument();
    expect(locked.getByText('skills')).toBeInTheDocument();
    expect(locked.getByText("I don't know how to answer")).toBeInTheDocument();
  });

  it('Think again on Q2 lists the cards in the order the student locked', async () => {
    const taskBody = { cards: [{ cardId: 'c1', text: 'Trade' }, { cardId: 'c2', text: 'Machines' }, { cardId: 'c3', text: 'Cities' }] };
    const initialArtifact = { slot: 'Q2', orderedCardIds: ['c3', 'c1', 'c2'] };
    vi.mocked(api.getStudentTask).mockResolvedValue({ slot: 'Q2', phase: 'CHALLENGED', stem: 'Rank them', draftArtifact: null, taskBody, initialArtifact, initialConfidence: 7 } as unknown as StudentTaskDTO);
    await render(<TaskRunner />);
    const ranked = (await lockedAnswer()).getByText('Cities').closest('ol')!;
    expect([...ranked.querySelectorAll('li')].map((row) => row.textContent)).toEqual(['1Cities', '2Trade', '3Machines']);
  });

  it('Think again on Q3 lists the path, the cost and the reason', async () => {
    const initialArtifact = { slot: 'Q3', judgmentOptionId: 'o2', tradeOffId: 't2', reasonId: 'r3' };
    vi.mocked(api.getStudentTask).mockResolvedValue({ slot: 'Q3', phase: 'CHALLENGED', stem: 'Which plan?', draftArtifact: null, taskBody: q3Body, initialArtifact, initialConfidence: 7 } as unknown as StudentTaskDTO);
    await render(<TaskRunner />);
    const locked = await lockedAnswer();
    expect(locked.getByText('Plan B')).toBeInTheDocument();
    expect(locked.getByText('Dearer')).toBeInTheDocument();
    expect(locked.getByText('It uses more staff')).toBeInTheDocument();
  });

  const q4Body = {
    frame: 'It shows [a] but not [b].',
    slots: [{ slotId: 'a', label: 'Shows' }, { slotId: 'b', label: 'Gap' }],
    cards: [{ cardId: 'c1', text: 'Alpha' }, { cardId: 'c2', text: 'Beta' }, { cardId: 'c3', text: 'Gamma' }],
  };
  const blank = (text: string) => screen.getByRole('button', { name: text, description: /./ });

  it('Q4 places a held card in a blank', async () => {
    const onChange = vi.fn();
    await render(<Q4Editor body={q4Body} value={{ slot: 'Q4', placements: [] }} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Beta' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Tap to place the card here' })[1]!);
    expect(onChange).toHaveBeenCalledWith({ slot: 'Q4', placements: [{ slotId: 'b', cardId: 'c2' }] });
  });

  it('Q4 keeps placements in the order of the blanks', async () => {
    const onChange = vi.fn();
    await render(<Q4Editor body={q4Body} value={{ slot: 'Q4', placements: [{ slotId: 'b', cardId: 'c2' }] }} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tap to place the card here' }));
    expect(onChange).toHaveBeenCalledWith({ slot: 'Q4', placements: [{ slotId: 'a', cardId: 'c1' }, { slotId: 'b', cardId: 'c2' }] });
  });

  it('Q4 takes a used card out of the set, and a filled blank swaps its card', async () => {
    const onChange = vi.fn();
    await render(<Q4Editor body={q4Body} value={{ slot: 'Q4', placements: [{ slotId: 'a', cardId: 'c1' }] }} onChange={onChange} />);
    expect(document.querySelectorAll('.word-card')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Gamma' }));
    fireEvent.click(blank('Alpha'));
    expect(onChange).toHaveBeenCalledWith({ slot: 'Q4', placements: [{ slotId: 'a', cardId: 'c3' }] });
  });

  it('Q4 returns a card when its blank is tapped with nothing held', async () => {
    const onChange = vi.fn();
    await render(<Q4Editor body={q4Body} value={{ slot: 'Q4', placements: [{ slotId: 'a', cardId: 'c1' }] }} onChange={onChange} />);
    fireEvent.click(blank('Alpha'));
    expect(onChange).toHaveBeenCalledWith({ slot: 'Q4', placements: [] });
  });

  it('Q4 needs every blank filled', () => {
    const task = { slot: 'Q4', taskBody: q4Body } as unknown as StudentTaskDTO;
    expect(isComplete(task, { slot: 'Q4', placements: [{ slotId: 'a', cardId: 'c1' }] })).toBe(false);
    expect(isComplete(task, { slot: 'Q4', placements: [{ slotId: 'a', cardId: 'c1' }, { slotId: 'b', cardId: 'c2' }] })).toBe(true);
  });

  it('Q5 counts characters and stops at 120', async () => {
    await render(<Q5Editor body={q5Body} value={{ slot: 'Q5', answers: [{ starterId: 's1', text: 'abc' }] }} onChange={noop} />);
    expect(screen.getByText('3/120')).toBeInTheDocument();
    expect(screen.getAllByRole('textbox')[0]).toHaveAttribute('maxLength', '120');
  });

  it('Q5 keeps answers in the order of the sentences', async () => {
    const onChange = vi.fn();
    await render(<Q5Editor body={q5Body} value={{ slot: 'Q5', answers: [{ starterId: 's2', text: 'b' }] }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Jobs depend on...'), { target: { value: 'a' } });
    expect(onChange).toHaveBeenCalledWith({ slot: 'Q5', answers: [{ starterId: 's1', text: 'a' }, { starterId: 's2', text: 'b' }] });
  });

  it('a Q5 button replaces typed text and locks the box, and tapping it again clears it', async () => {
    const onChange = vi.fn();
    const label = "I don't know how to answer";
    const { unmount } = await render(<Q5Editor body={q5Body} value={{ slot: 'Q5', answers: [{ starterId: 's1', text: 'abc' }] }} onChange={onChange} />);
    fireEvent.click(screen.getAllByRole('button', { name: label })[0]!);
    expect(onChange).toHaveBeenCalledWith({ slot: 'Q5', answers: [{ starterId: 's1', text: label, declared: 'DONT_KNOW' }] });
    unmount();
    await render(<Q5Editor body={q5Body} value={{ slot: 'Q5', answers: [{ starterId: 's1', text: label, declared: 'DONT_KNOW' }] }} onChange={onChange} />);
    expect(screen.getByLabelText('Jobs depend on...')).toBeDisabled();
    fireEvent.click(screen.getAllByRole('button', { name: label })[0]!);
    expect(onChange).toHaveBeenLastCalledWith({ slot: 'Q5', answers: [] });
  });

  it('Q5 needs every sentence finished or marked', () => {
    const task = { slot: 'Q5', taskBody: q5Body } as unknown as StudentTaskDTO;
    expect(isComplete(task, { slot: 'Q5', answers: [{ starterId: 's1', text: 'a' }] })).toBe(false);
    expect(isComplete(task, { slot: 'Q5', answers: [{ starterId: 's1', text: '   ' }, { starterId: 's2', text: 'b' }] })).toBe(false);
    expect(isComplete(task, { slot: 'Q5', answers: [{ starterId: 's1', text: 'a' }, { starterId: 's2', text: 'unsure', declared: 'DONT_KNOW' }] })).toBe(true);
  });
});

describe('smooth steps', () => {
  it('shows the prompt from the lock reply, with no second request', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ draftArtifact: { slot: 'Q1', answerId: 'a1', evidenceId: 'e1' } }));
    vi.mocked(api.lockTask).mockResolvedValue({ deliveryId: 'd', message: 'Think about this', lockedSummary: { answerText: 'x', evidenceText: 'y', confidence: 5 } });
    await render(<TaskRunner />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue →' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lock in answer' }));
    expect(await screen.findByText('Think about this')).toBeInTheDocument();
    expect(api.getChallenge).not.toHaveBeenCalled();
  });

  it('fetches the next task before the student submits', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(lockedTask());
    await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Submit Q1' });
    await waitFor(() => expect(api.getStudentTask).toHaveBeenCalledWith('att1', 'Q2'));
  });

  it('a failed load offers Try again and does not say the set was reset', async () => {
    vi.mocked(api.getStudentTask).mockRejectedValue(new api.ApiError(500, 'INTERNAL'));
    await render(<TaskRunner />);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('This link is no longer available.')).toBeNull();
  });
});

describe('answer trace', () => {
  beforeEach(() => sessionStorage.clear());

  const opened = () => q1({ draftArtifact: { slot: 'Q1', answerId: 'a1', evidenceId: 'e1' } });

  it('sends every change before locking, and the time on the task', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    vi.mocked(api.lockTask).mockResolvedValue({} as never);
    await render(<TaskRunner />);
    await screen.findByRole('radio', { name: /First statement/ });
    choose('First statement');
    choose('Second statement');
    fireEvent.click(screen.getAllByRole('radio')[2]!);
    const next = screen.getByRole('button', { name: 'Continue →' });
    await waitFor(() => expect(next).not.toHaveAttribute('aria-disabled'), { timeout: 2000 });
    fireEvent.click(next);
    fireEvent.click(screen.getByRole('button', { name: 'Lock in answer' }));
    await waitFor(() => expect(api.lockTask).toHaveBeenCalled());
    const sent = vi.mocked(api.lockTask).mock.calls[0]![2];
    expect(sent.answerChanges?.map((c) => c.change)).toEqual(['A', 'B', 'Card A']);
    expect(sent.secondsOnTask).toBeGreaterThanOrEqual(0);
  });

  it('keeps the start and earlier changes through a reload', async () => {
    sessionStorage.setItem('logina.trace.att1.Q1', JSON.stringify({ startedAt: Date.now() - 30_000, changes: [{ at: 12, change: 'A' }] }));
    vi.mocked(api.getStudentTask).mockResolvedValue(opened());
    vi.mocked(api.lockTask).mockResolvedValue({} as never);
    await render(<TaskRunner />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue →' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lock in answer' }));
    await waitFor(() => expect(api.lockTask).toHaveBeenCalled());
    const sent = vi.mocked(api.lockTask).mock.calls[0]![2];
    expect(sent.answerChanges).toEqual([{ at: 12, change: 'A' }]);
    expect(sent.secondsOnTask).toBeGreaterThanOrEqual(30);
  });

  it('sends changes after the prompt on submit, then clears the trace', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(lockedTask());
    vi.mocked(api.submitTask).mockResolvedValue({ slot: 'Q1', recordedChoice: 'REVISE', nextSlot: 'Q2', attemptStatus: 'IN_PROGRESS' });
    await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Submit Q1' });
    choose('Second statement');
    fireEvent.click(screen.getByRole('button', { name: 'Back to your first answer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit Q1' }));
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(vi.mocked(api.submitTask).mock.calls[0]![2].answerChanges?.map((c) => c.change)).toEqual(['B', 'A']);
    expect(sessionStorage.getItem('logina.trace.att1.Q1')).toBeNull();
  });

  it('never logs the words a student types', () => {
    const task = { slot: 'Q5', taskBody: { starters: [] } } as unknown as StudentTaskDTO;
    expect(describeChange(task, { slot: 'Q5', answers: [] }, { slot: 'Q5', answers: [{ starterId: 's1', text: 'secret words' }] })).toEqual(['s1']);
    expect(describeChange(task, { slot: 'Q5', answers: [] }, { slot: 'Q5', answers: [{ starterId: 's1', text: 'x', declared: 'DONT_KNOW' }] })).toEqual(['s1=DONT_KNOW']);
  });

  it('logs typing in one sentence as one change', () => {
    const trace = createTrace('a', 'Q5');
    trace.start();
    trace.record('s1');
    trace.record('s1');
    trace.record('s2');
    expect(trace.changes().map((c) => c.change)).toEqual(['s1', 's2']);
  });

  it('names Q3 and Q4 changes for a researcher', () => {
    const q3 = { slot: 'Q3' } as StudentTaskDTO;
    expect(describeChange(q3, { slot: 'Q3', judgmentOptionId: 'O1' }, { slot: 'Q3', judgmentOptionId: 'O1', tradeOffId: 'D1' })).toEqual(['cost=D1']);
    const q4 = { slot: 'Q4' } as StudentTaskDTO;
    expect(describeChange(q4, { slot: 'Q4', placements: [{ slotId: 'a', cardId: 'c1' }] }, { slot: 'Q4', placements: [] })).toEqual(['a=empty']);
  });
});

describe('results', () => {
  const verdict = (right: boolean, reasonKey: string) => ({ right, reasonKey });
  const rows = {
    RIGHT_RIGHT: [verdict(true, 'q1.full'), verdict(true, 'q1.full')],
    WRONG_RIGHT: [verdict(false, 'q1.partial'), verdict(true, 'q1.full')],
    RIGHT_WRONG: [verdict(true, 'q1.full'), verdict(false, 'q1.partial')],
    WRONG_WRONG: [verdict(false, 'q1.partial'), verdict(false, 'q1.partial')],
  } as const;
  const row = (slot: string, outcome: keyof typeof rows) => ({
    slot,
    choice: 'KEEP',
    outcome,
    initialVerdict: rows[outcome][0],
    finalVerdict: rows[outcome][1],
    initial: { label: 'B', text: 'first text' },
    challengeMessage: 'Does your evidence show both parts?',
    final: { label: 'A', text: 'final text' },
    confidenceBefore: 6,
    confidenceAfter: 8,
    explanations: [{ optionId: 'o1', relationLabel: 'Partly', text: 'It backs one part.' }],
  });
  const five = [row('Q1', 'WRONG_RIGHT'), row('Q2', 'RIGHT_RIGHT'), row('Q3', 'RIGHT_WRONG'), row('Q4', 'WRONG_WRONG'), row('Q5', 'RIGHT_RIGHT')];

  it('says how many were right at the end and how many thinking again fixed', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue(five as never);
    await render(<ResultSet />);
    expect(await screen.findByText('3 of 5')).toBeInTheDocument();
    expect(screen.getByText('right at the end.')).toBeInTheDocument();
    expect(screen.getByText('On 1 task, thinking again took you from wrong to right.')).toBeInTheDocument();
  });

  it('hides the wrong-to-right sentence when no task went that way, and counts plurals', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue([row('Q1', 'RIGHT_RIGHT'), row('Q2', 'RIGHT_RIGHT'), row('Q3', 'RIGHT_RIGHT')] as never);
    await render(<ResultSet />);
    expect(await screen.findByText('3 of 5')).toBeInTheDocument();
    expect(screen.queryByText(/thinking again took you/)).toBeNull();
  });

  it('pluralises the wrong-to-right sentence', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue([row('Q1', 'WRONG_RIGHT'), row('Q2', 'WRONG_RIGHT')] as never);
    await render(<ResultSet />);
    expect(await screen.findByText('On 2 tasks, thinking again took you from wrong to right.')).toBeInTheDocument();
  });

  it('names each outcome in plain words in its own row, with no Keep or Revise', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue(five as never);
    await render(<ResultSet />);
    await screen.findByText('3 of 5');
    const table = within(screen.getByRole('table'));
    expect(table.getAllByText('Was right and stayed right')).toHaveLength(2);
    for (const words of ['Was wrong, then got it right', 'Was right, then got it wrong', 'Was wrong and stayed wrong']) expect(table.getByText(words)).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'What happened' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'How sure you were' })).toBeInTheDocument();
    expect(table.getAllByText('6 → 8')).toHaveLength(5);
    expect(screen.queryByText(/\bKeep\b/)).toBeNull();
    expect(screen.queryByText(/\bRevise\b/)).toBeNull();
    expect(document.querySelector('table')).toHaveClass('results-table');
  });

  it('gives each See why link a name with the task and the outcome', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue(five as never);
    await render(<ResultSet />);
    expect(await screen.findByRole('link', { name: 'See why Q1, Was wrong, then got it right' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See why Q3, Was right, then got it wrong' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /^See why/ })[0]!.closest('td')).toHaveClass('text-right');
  });

  it('gives the five-segment bar a text alternative naming each task and outcome', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue(five as never);
    await render(<ResultSet />);
    const bar = await screen.findByRole('img', { name: /Q1/ });
    expect(bar).toHaveAccessibleName('Q1: Was wrong, then got it right; Q2: Was right and stayed right; Q3: Was right, then got it wrong; Q4: Was wrong and stayed wrong; Q5: Was right and stayed right');
    expect(bar.children).toHaveLength(5);
  });

  it('copes with a task that has no answer yet', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue([row('Q1', 'RIGHT_RIGHT')] as never);
    await render(<ResultSet />);
    expect(await screen.findByText('1 of 5')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Q2: not answered/ })).toBeInTheDocument();
  });

  it('shows the new disclaimer and no confidence flag or code', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue(five as never);
    await render(<ResultSet />);
    expect(await screen.findByText('This page shows what you answered before and after thinking again. It gives no marks and does not rank you.')).toBeInTheDocument();
    expect(screen.queryByText(/needs help/)).toBeNull();
    expect(screen.queryByText('PARTICIPANT CODE')).toBeNull();
  });

  it('results stay locked until all five are done', async () => {
    vi.mocked(api.getFeedback).mockRejectedValue(new api.ApiError(409, 'ATTEMPT_INCOMPLETE'));
    await render(<ResultSet />);
    expect(await screen.findByText('Finish every task first.')).toBeInTheDocument();
  });

  it('the detail page names the outcome beside the title and gives a Why with two lines', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue(five as never);
    await render(<ResultDetail />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Q1 Statement' })).toBeInTheDocument();
    expect(screen.getByText('Was wrong, then got it right')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Why' })).toBeInTheDocument();
    expect(screen.getByText('Your first answer was not right yet.')).toBeInTheDocument();
    expect(screen.getByText('The evidence only backs up part of the statement.')).toBeInTheDocument();
    expect(screen.getByText('Your final answer is right.')).toBeInTheDocument();
    expect(screen.getByText('The evidence backs up the whole statement.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'More about the choices' })).toBeInTheDocument();
    expect(screen.getByText('It backs one part.')).toBeInTheDocument();
    expect(screen.queryByText('Feedback for you')).toBeNull();
    expect(screen.getByText('Does your evidence show both parts?')).toBeInTheDocument();
  });

  it('the detail page shows one line when both answers have the same reason', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue([row('Q1', 'RIGHT_RIGHT')] as never);
    await render(<ResultDetail />);
    expect(await screen.findByText('Your first and final answers were both right.')).toBeInTheDocument();
    expect(screen.getAllByText('The evidence backs up the whole statement.')).toHaveLength(1);
    expect(screen.queryByText('Your first answer was right.')).toBeNull();
  });

  it('the detail page says plainly when both answers are still wrong for the same reason', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue([row('Q1', 'WRONG_WRONG')] as never);
    await render(<ResultDetail />);
    expect(await screen.findByText('Neither your first nor your final answer was right yet.')).toBeInTheDocument();
    expect(screen.getAllByText('The evidence only backs up part of the statement.')).toHaveLength(1);
  });

  it('the detail page says plainly when the task is not found or fails', async () => {
    vi.mocked(api.getFeedback).mockRejectedValue(new api.ApiError(409, 'ATTEMPT_INCOMPLETE'));
    await render(<ResultDetail />);
    expect(await screen.findByText('Finish every task first.')).toBeInTheDocument();
  });

  const table = { caption: 'Employed workers by sector (%)', columns: ['2010', '2021'], rows: [{ label: 'Agriculture', values: [49.5, 29.1] }, { label: 'Services', values: [29.5, 37.8] }], sourceRef: 'Table 8.1' };

  it('See why shows the lesson material under the Why when the row carries it', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue([{ ...row('Q1', 'WRONG_WRONG'), taskBody: { material: { table } } }] as never);
    await render(<ResultDetail />);
    const box = await screen.findByRole('region', { name: 'From the lesson' });
    expect(within(box).getByRole('list', { name: 'Employed workers by sector (%)' })).toBeInTheDocument();
    fireEvent.click(within(box).getByRole('button', { name: '2021' }));
    expect(within(box).getByRole('button', { name: /^Agriculture/ })).toHaveTextContent('29.1%');
    const why = screen.getByRole('heading', { name: 'Why' });
    expect(why.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('See why on Q2 lists the lesson lines as turned cards, with nothing to rank', async () => {
    params.slot = 'Q2';
    const taskBody = { basis: 'b', cards: [{ cardId: 'k1', text: 'One', sourceLine: 'Cities grow and draw workers.', keyPhrase: 'draw workers' }, { cardId: 'k2', text: 'Two' }] };
    vi.mocked(api.getFeedback).mockResolvedValue([{ ...row('Q2', 'RIGHT_RIGHT'), taskBody }] as never);
    await render(<ResultDetail />);
    const box = await screen.findByRole('region', { name: 'From the lesson' });
    expect(box.querySelector('mark')).toHaveTextContent('draw workers');
    expect(within(box).queryAllByRole('button')).toHaveLength(0);
  });

  it('See why shows no box when the row has no material', async () => {
    vi.mocked(api.getFeedback).mockResolvedValue([row('Q1', 'WRONG_WRONG'), { ...row('Q2', 'RIGHT_RIGHT'), taskBody: { basis: 'b', cards: [{ cardId: 'k1', text: 'One' }] } }] as never);
    const { unmount } = await render(<ResultDetail />);
    await screen.findByRole('heading', { name: 'Why' });
    expect(screen.queryByText('From the lesson')).toBeNull();
    unmount();
    params.slot = 'Q2';
    await render(<ResultDetail />);
    await screen.findByRole('heading', { name: 'Why' });
    expect(screen.queryByText('From the lesson')).toBeNull();
  });
});
