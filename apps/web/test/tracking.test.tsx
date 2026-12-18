import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ClassTrackingDTO, TraceDTO } from '@logina/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TracePage } from '@/features/tracking/TracePage';
import { TrackingPage } from '@/features/tracking/TrackingPage';
import * as api from '@/lib/api';
import { renderWithI18n } from './utils';

/** The route params: the class results page reads the assignment, the one-student page an attempt and a task. */
const params: { id: string; slot?: string } = { id: 'asg1' };

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  useParams: () => params,
  /** A plain link with the route filled in, so a test can read where it goes. */
  Link: ({ children, to, params, ...rest }: { children: ReactNode; to: string; params?: Record<string, string> }) => (
    <a href={Object.entries(params ?? {}).reduce((path, [key, value]) => path.replace(`$${key}`, value), to)} {...rest}>{children}</a>
  ),
}));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<object>()),
  getTracking: vi.fn(),
  getTrace: vi.fn(),
  getMyAssignments: vi.fn(async () => ({ assignments: [] })),
}));
vi.mock('@/lib/auth', () => ({ ensureSession: vi.fn(async () => {}), idToken: vi.fn(async () => 't'), renewSession: vi.fn(async () => {}) }));

const render = (ui: React.ReactElement, lang: 'en' | 'vi' = 'en') =>
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>, { lang });

type Person = ClassTrackingDTO['participants'][number];
const person = (over: Partial<Person> & Pick<Person, 'attemptId' | 'displayNumber' | 'outcomes'>): Person => ({
  confidences: { Q1: 6, Q2: 6, Q3: 6, Q4: 6, Q5: 6 },
  endedWrongCount: 0,
  needsFollowUp: false,
  isSimulated: true,
  status: 'COMPLETE',
  submittedCount: 5,
  keepCount: 3,
  reviseCount: 2,
  ...over,
});

/** Four students: 1 and 3 did well, 7 and 9 need follow-up. Student 7 has not submitted Q5. */
const tracking: ClassTrackingDTO = {
  assignmentId: 'asg1',
  revision: 1,
  releaseLabels: { Q1: 'r1', Q2: 'r1', Q3: 'r1', Q4: 'r1', Q5: 'r1' },
  counts: { started: 4, complete: 3 },
  outcomeTotals: { RIGHT_RIGHT: 13, WRONG_RIGHT: 1, RIGHT_WRONG: 2, WRONG_WRONG: 3 },
  rightAtEndBySlot: { Q1: 2, Q2: 4, Q3: 2, Q4: 3, Q5: 3 },
  mistakes: [
    { slot: 'Q3', reasonKey: 'q3.reason', attemptIds: ['att7', 'att9'] },
    { slot: 'Q1', reasonKey: 'q1.partial', attemptIds: ['att7'] },
    { slot: 'Q1', reasonKey: 'q1.wrongStatement', attemptIds: ['att9'] },
    { slot: 'Q4', reasonKey: 'q4.misfit', attemptIds: ['att7'] },
  ],
  participants: [
    person({
      attemptId: 'att7',
      displayNumber: 7,
      outcomes: { Q1: 'WRONG_WRONG', Q2: 'RIGHT_RIGHT', Q3: 'RIGHT_WRONG', Q4: 'WRONG_WRONG' },
      confidences: { Q1: 9, Q2: 9, Q3: 9, Q4: 8 },
      endedWrongCount: 3,
      needsFollowUp: true,
      flag: 'CONFIDENT_NEEDS_HELP',
      status: 'IN_PROGRESS',
      submittedCount: 4,
    }),
    person({ attemptId: 'att1', displayNumber: 1, outcomes: { Q1: 'RIGHT_RIGHT', Q2: 'RIGHT_RIGHT', Q3: 'RIGHT_RIGHT', Q4: 'RIGHT_RIGHT', Q5: 'RIGHT_RIGHT' }, confidences: { Q1: 3, Q2: 3, Q3: 4, Q4: 3, Q5: 3 }, flag: 'UNSURE_DOING_WELL' }),
    person({ attemptId: 'att9', displayNumber: 9, outcomes: { Q1: 'WRONG_WRONG', Q2: 'RIGHT_RIGHT', Q3: 'RIGHT_WRONG', Q4: 'RIGHT_RIGHT', Q5: 'RIGHT_RIGHT' }, endedWrongCount: 2, needsFollowUp: true }),
    person({ attemptId: 'att3', displayNumber: 3, outcomes: { Q1: 'WRONG_RIGHT', Q2: 'RIGHT_RIGHT', Q3: 'RIGHT_RIGHT', Q4: 'RIGHT_RIGHT', Q5: 'RIGHT_RIGHT' } }),
  ],
  perTask: (['Q1', 'Q2', 'Q3', 'Q4', 'Q5'] as const).map((slot) => ({
    slot,
    submitted: slot === 'Q5' ? 3 : 4,
    keep: 2,
    revise: 2,
    avgConfidenceBefore: 6,
    avgConfidenceAfter: 6.5,
    deliveredChallenges: slot === 'Q1' ? [{ label: 'TN1', message: 'Compare the figures.', count: 3, revised: 1 }] : [],
  })),
  q1Relations: { releaseLabel: 'r1', denominator: 4, before: { full: 1, partial: 1, contradicts: 1, irrelevant: 1 }, after: { full: 2, partial: 1, contradicts: 1, irrelevant: 0 } },
};

const empty: ClassTrackingDTO = {
  ...tracking,
  counts: { started: 0, complete: 0 },
  outcomeTotals: { RIGHT_RIGHT: 0, WRONG_RIGHT: 0, RIGHT_WRONG: 0, WRONG_WRONG: 0 },
  rightAtEndBySlot: { Q1: 0, Q2: 0, Q3: 0, Q4: 0, Q5: 0 },
  mistakes: [],
  participants: [],
  perTask: tracking.perTask.map((row) => ({ ...row, submitted: 0, keep: 0, revise: 0, avgConfidenceBefore: null, avgConfidenceAfter: null, deliveredChallenges: [] })),
};

const square = (name: string) => screen.getByRole('link', { name });
const faded = (el: HTMLElement) => el.classList.contains('cr-fade');

beforeEach(() => {
  vi.clearAllMocks();
  params.id = 'asg1';
  delete params.slot;
  vi.mocked(api.getTracking).mockResolvedValue(tracking);
});

describe('Class results', () => {
  it('is titled Class results with three tabs, the second counting the mistakes', async () => {
    await render(<TrackingPage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Class results' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Overview', 'Common mistakes4', 'Think-again prompts']);
    expect(screen.getByText('4 students started, 3 finished.')).toBeInTheDocument();
    expect(screen.getByText('14 of 19 answers were right at the end, 15 before “Think again”.')).toBeInTheDocument();
  });

  it('four outcome cards show their counts out of every submitted answer', async () => {
    await render(<TrackingPage />);
    const cards = within(await screen.findByRole('group', { name: 'Answers by outcome' })).getAllByRole('button');
    expect(cards.map((card) => card.textContent)).toEqual([
      'Was right and stayed right13 of 19',
      'Was wrong, then got it right1 of 19',
      'Was right, then got it wrong2 of 19',
      'Was wrong and stayed wrong3 of 19',
    ]);
    for (const card of cards) expect(card).toHaveAttribute('aria-pressed', 'false');
  });

  it('a square is a link named by student, task and outcome, and opens that student on that task', async () => {
    await render(<TrackingPage />);
    expect(await screen.findByRole('link', { name: 'Student 7, Q3, Was right, then got it wrong' })).toHaveAttribute('href', '/t/attempts/att7/trace/Q3');
    expect(square('Student 3, Q1, Was wrong, then got it right')).toHaveAttribute('href', '/t/attempts/att3/trace/Q1');
    expect(screen.getAllByRole('link', { name: /^Student \d, Q\d, / })).toHaveLength(19);
  });

  it('a task not yet submitted is an empty outline, not a link, and not counted wrong', async () => {
    await render(<TrackingPage />);
    const open = await screen.findByRole('img', { name: 'Student 7, Q5, Not submitted yet' });
    expect(open).toHaveClass('cr-none');
    expect(screen.queryByRole('link', { name: /Student 7, Q5/ })).toBeNull();
    const footer = screen.getByRole('row', { name: /Right at the end/ });
    expect(within(footer).getAllByRole('cell').map((cell) => cell.textContent).slice(0, 5)).toEqual(['2 of 4', '4 of 4', '2 of 4', '3 of 4', '3 of 3']);
  });

  it('pressing a card fades the other squares, and pressing it again clears that', async () => {
    await render(<TrackingPage />);
    const card = await screen.findByRole('button', { name: /^Was wrong, then got it right/ });
    fireEvent.click(card);
    expect(card).toHaveAttribute('aria-pressed', 'true');
    expect(faded(square('Student 3, Q1, Was wrong, then got it right'))).toBe(false);
    expect(square('Student 3, Q1, Was wrong, then got it right')).toHaveClass('cr-on');
    expect(faded(square('Student 1, Q1, Was right and stayed right'))).toBe(true);
    expect(faded(screen.getByRole('img', { name: 'Student 7, Q5, Not submitted yet' }))).toBe(true);
    fireEvent.click(card);
    expect(card).toHaveAttribute('aria-pressed', 'false');
    expect(faded(square('Student 1, Q1, Was right and stayed right'))).toBe(false);
  });

  it('hovering or focusing a card highlights for as long as it lasts', async () => {
    await render(<TrackingPage />);
    const card = await screen.findByRole('button', { name: /^Was right, then got it wrong/ });
    fireEvent.mouseEnter(card);
    expect(faded(square('Student 1, Q1, Was right and stayed right'))).toBe(true);
    expect(faded(square('Student 9, Q3, Was right, then got it wrong'))).toBe(false);
    fireEvent.mouseLeave(card);
    expect(faded(square('Student 1, Q1, Was right and stayed right'))).toBe(false);
    fireEvent.focus(card);
    expect(faded(square('Student 1, Q1, Was right and stayed right'))).toBe(true);
    fireEvent.blur(card);
    expect(faded(square('Student 1, Q1, Was right and stayed right'))).toBe(false);
  });

  it('students who need follow-up are listed first, above the dashed line, with their badge and the footnote', async () => {
    await render(<TrackingPage />);
    const grid = await screen.findByRole('table', { name: 'Every student, every task' });
    expect(within(grid).getAllByRole('link', { name: /^Student \d+$/ }).map((link) => link.textContent)).toEqual(['Student 7', 'Student 9', 'Student 1', 'Student 3']);
    expect(within(grid).getByRole('rowheader', { name: 'Needs follow-up' })).toBeInTheDocument();
    const [followUp, others] = grid.querySelectorAll('tbody');
    expect(within(followUp!).getByRole('link', { name: 'Student 9' })).toBeInTheDocument();
    expect(within(others!).getByRole('link', { name: 'Student 1' })).toBeInTheDocument();
    expect(within(grid).getAllByText('Confident, but needs help')[0]).toHaveAttribute('data-slot', 'badge');
    expect(within(grid).getAllByText('Unsure, but doing well')[0]).toHaveAttribute('data-slot', 'badge');
    expect(within(grid).getByRole('link', { name: 'Student 7' })).toHaveAttribute('href', '/t/attempts/att7/trace/Q1');
    expect(screen.getByText(/^Students above the dashed line were wrong at the end on two or more tasks\./)).toBeInTheDocument();
  });

  it('on a narrow screen the badge column hides, and the flag stays in the row header for assistive tech and in the tooltip', async () => {
    await render(<TrackingPage />);
    const grid = await screen.findByRole('table', { name: 'Every student, every task' });
    const header = within(grid).getByRole('link', { name: 'Student 7' }).closest('th')!;
    expect(header.querySelector('.cr-flag-sr')).toHaveTextContent('Confident, but needs help');
    expect(within(grid).getAllByText('Confident, but needs help', { selector: '[data-slot="badge"]' })[0]!.closest('td')).toHaveClass('cr-flagcol');
    act(() => square('Student 7, Q3, Was right, then got it wrong').focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Confident, but needs help');
  });

  it('a legend explains the empty outline', async () => {
    await render(<TrackingPage />);
    expect(await screen.findByText('Empty outline: not answered yet')).toBeInTheDocument();
  });

  it('a pressed card shows a mark that hovering does not', async () => {
    await render(<TrackingPage />);
    const card = await screen.findByRole('button', { name: /^Was right and stayed right/ });
    fireEvent.mouseEnter(card);
    expect(card.querySelector('.cr-pin')).toBeNull();
    fireEvent.click(card);
    expect(card.querySelector('.cr-pin')).not.toBeNull();
  });

  it('pointing at or focusing the most common mistake highlights that group', async () => {
    await render(<TrackingPage />);
    const top = await screen.findByRole('button', { name: /Most common mistake/ });
    for (const [on, off] of [[fireEvent.mouseEnter, fireEvent.mouseLeave], [fireEvent.focus, fireEvent.blur]] as const) {
      on(top);
      expect(square('Student 7, Q3, Was right, then got it wrong')).toHaveClass('cr-on');
      expect(square('Student 9, Q3, Was right, then got it wrong')).toHaveClass('cr-on');
      expect(faded(square('Student 7, Q1, Was wrong and stayed wrong'))).toBe(true);
      expect(faded(square('Student 1, Q3, Was right and stayed right'))).toBe(true);
      off(top);
      expect(faded(square('Student 7, Q1, Was wrong and stayed wrong'))).toBe(false);
    }
  });

  it('a focused square keeps a visible ring while a highlight is on (checked in the CSS: jsdom draws no focus rings)', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/components.css'), 'utf8');
    expect(css).toMatch(/\.cr-sq\.cr-fade:focus-visible\{opacity:1\}/);
    expect(css).toMatch(/\.cr-sq\.cr-on:focus-visible\{outline:[^}]*var\(--accent\)[^}]*box-shadow:[^}]*var\(--ink\)/);
  });

  it('the follow-up switch hides everyone else', async () => {
    await render(<TrackingPage />);
    const only = await screen.findByRole('switch', { name: 'Show only students who need follow-up' });
    expect(only).not.toBeChecked();
    fireEvent.click(only);
    expect(only).toBeChecked();
    expect(screen.queryByRole('link', { name: 'Student 1' })).toBeNull();
    expect(screen.queryByRole('link', { name: /^Student 3, / })).toBeNull();
    expect(screen.getByRole('link', { name: 'Student 7' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Student 9' })).toBeInTheDocument();
  });

  const noLineNote = /^Students shown here were wrong at the end on two or more tasks\. /;

  it('with the switch on no dashed line is drawn, so the footnote does not mention one', async () => {
    await render(<TrackingPage />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Show only students who need follow-up' }));
    expect(screen.getByText(noLineNote)).toBeInTheDocument();
    expect(screen.queryByText(/dashed line/)).toBeNull();
  });

  it('when every student needs follow-up no dashed line is drawn, so the footnote does not mention one', async () => {
    vi.mocked(api.getTracking).mockResolvedValue({ ...tracking, participants: tracking.participants.map((p) => ({ ...p, needsFollowUp: true })) });
    const { container } = await render(<TrackingPage />);
    await screen.findByRole('table', { name: 'Every student, every task' });
    expect(container.querySelector('.cr-below')).toBeNull();
    expect(screen.getByText(noLineNote)).toBeInTheDocument();
    expect(screen.queryByText(/dashed line/)).toBeNull();
  });

  it('with the switch on and no one to follow up, the grid says so', async () => {
    vi.mocked(api.getTracking).mockResolvedValue({ ...tracking, participants: tracking.participants.map((p) => ({ ...p, needsFollowUp: false })) });
    await render(<TrackingPage />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Show only students who need follow-up' }));
    expect(screen.getByText('No student needs follow-up.')).toBeInTheDocument();
  });

  it('focusing a square shows the outcome, the reason and the final confidence', async () => {
    await render(<TrackingPage />);
    const wrong = await screen.findByRole('link', { name: 'Student 7, Q3, Was right, then got it wrong' });
    act(() => wrong.focus());
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('Student 7, Q3 Trade-off');
    expect(tip).toHaveTextContent('Was right, then got it wrong');
    expect(tip).toHaveTextContent('Their first answer was right. Their final one is wrong. The reason is not backed by the material.');
    expect(tip).toHaveTextContent('How sure at the end: 9 out of 10');
  });

  it('a square that ended right has no reason line in its tooltip', async () => {
    await render(<TrackingPage />);
    const right = await screen.findByRole('link', { name: 'Student 3, Q1, Was wrong, then got it right' });
    act(() => right.focus());
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('Was wrong, then got it right');
    expect(tip).toHaveTextContent('Their first answer was wrong. Their final one is right.');
    expect(tip).not.toHaveTextContent('The evidence');
    expect(tip).toHaveTextContent('How sure at the end: 6 out of 10');
  });

  it('the most common mistake leads to the Common mistakes tab', async () => {
    await render(<TrackingPage />);
    const top = await screen.findByRole('button', { name: /Most common mistake/ });
    expect(top).toHaveTextContent('Q3 (2 students): The reason is not backed by the material.');
    expect(top).toHaveTextContent('See all 4 mistakes');
    fireEvent.click(top);
    expect(screen.getByRole('tab', { name: /Common mistakes/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Students who went wrong in the same way on the same task, largest group first.')).toBeInTheDocument();
    const group = screen.getByRole('heading', { name: 'The reason is not backed by the material.' }).closest('section')!;
    expect(within(group).getByRole('link', { name: 'Student 7' })).toHaveAttribute('href', '/t/attempts/att7/trace/Q3');
    expect(within(group).getByRole('link', { name: 'Student 9' })).toHaveAttribute('href', '/t/attempts/att9/trace/Q3');
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'The reason is not backed by the material.',
      'The evidence only backs up part of the statement.',
      'The statement does not match the material.',
      'A card does not fit where it was placed.',
    ]);
  });

  it('with no mistakes there is no most common mistake line', async () => {
    vi.mocked(api.getTracking).mockResolvedValue({ ...tracking, mistakes: [] });
    await render(<TrackingPage />);
    await screen.findByRole('table', { name: 'Every student, every task' });
    expect(screen.queryByText('Most common mistake')).toBeNull();
  });

  it('the Think-again prompts tab keeps the prompts table', async () => {
    await render(<TrackingPage />);
    fireEvent.mouseDown(await screen.findByRole('tab', { name: 'Think-again prompts' }));
    expect(screen.getByText('Compare the figures.')).toBeInTheDocument();
    expect(screen.getByText('1 of 3 revised')).toBeInTheDocument();
  });

  it('an empty class shows one sentence and no grid', async () => {
    vi.mocked(api.getTracking).mockResolvedValue(empty);
    const { container } = await render(<TrackingPage />);
    expect(await screen.findByText('No student has started yet.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Answers by outcome' })).toBeNull();
    expect(container.textContent).not.toMatch(/NaN/);
  });

  it('speaks Vietnamese too', async () => {
    await render(<TrackingPage />, 'vi');
    expect(await screen.findByRole('heading', { level: 1, name: 'Kết quả lớp học' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Học sinh 7, Q3, Ban đầu đúng, sau đó lại sai' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Chỉ hiện học sinh cần hỗ trợ thêm' })).toBeInTheDocument();
  });
});

const VERDICT_WRONG = { right: false, reasonKey: 'q1.contradicts' };
const VERDICT_RIGHT = { right: true, reasonKey: 'q1.full' };

/** Student 7 on Q1: wrong, saw Think again, stayed wrong. Q2 is right and stayed right; Q3 is not submitted yet. */
const trace = (over: Partial<TraceDTO> = {}): TraceDTO => ({
  assignmentId: 'asg1',
  participantCode: 'P-7K2M',
  isSimulated: false,
  releaseLabel: 'r4',
  outcome: 'WRONG_WRONG',
  initialVerdict: VERDICT_WRONG,
  finalVerdict: VERDICT_WRONG,
  slotChips: [
    { slot: 'Q1', choice: 'KEEP', outcome: 'WRONG_WRONG' },
    { slot: 'Q2', choice: 'KEEP', outcome: 'RIGHT_RIGHT' },
    { slot: 'Q3', choice: null, outcome: null },
    { slot: 'Q4', choice: 'REVISE', outcome: 'RIGHT_WRONG' },
    { slot: 'Q5', choice: 'REVISE', outcome: 'WRONG_RIGHT' },
  ],
  slot: 'Q1',
  questionStem: 'Which statement does the source support?',
  before: {
    answer: { letter: 'B', authoringLabel: 'A2', text: 'Fewer people work in farming.' },
    evidence: { letter: 'Card C', authoringLabel: 'E3', text: 'Table 8.1 shows shares.' },
    confidence: 9,
    lockedAt: '2026-10-31T03:31:00.000Z',
    relationLabel: 'Refuted',
  },
  challenge: { label: 'TN1', message: 'Does Table 8.1 give the number of workers, or their share?', whySelected: 'The evidence does not back up the statement.', studentChoice: 'KEEP' },
  after: {
    answer: { letter: 'B', authoringLabel: 'A2', text: 'Fewer people work in farming.', changed: false },
    evidence: { letter: 'Card C', authoringLabel: 'E3', text: 'Table 8.1 shows shares.', changed: false },
    confidenceBefore: 9,
    confidenceAfter: 9,
    submittedAt: '2026-10-31T03:32:00.000Z',
    relationLabel: 'Refuted',
  },
  ...over,
});

describe('One student', () => {
  beforeEach(() => {
    params.id = 'att7';
    params.slot = 'Q1';
    vi.mocked(api.getTrace).mockResolvedValue(trace());
  });

  it('is headed Student 7, read from the class results, and goes back to that class', async () => {
    await render(<TracePage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Student 7' })).toBeInTheDocument();
    expect(api.getTracking).toHaveBeenCalledWith('asg1');
    expect(screen.getByRole('link', { name: 'Back to class results' })).toHaveAttribute('href', '/t/assignments/asg1');
  });

  it('falls back to the participant code once the class results are in and do not list the student', async () => {
    vi.mocked(api.getTracking).mockResolvedValue({ ...tracking, participants: [] });
    await render(<TracePage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'P-7K2M' })).toBeInTheDocument();
  });

  it('while the class results load the heading and crumb say only Student, never a code or Not in research', async () => {
    vi.mocked(api.getTracking).mockReturnValue(new Promise(() => {}));
    const { container } = await render(<TracePage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Student' })).toBeInTheDocument();
    expect(container.querySelector('.crumbs')).toHaveTextContent('Student');
    expect(container.textContent).not.toMatch(/P-7K2M|Not in research/);
    expect(screen.getByRole('group', { name: 'Task' })).toBeInTheDocument();
  });

  it('when the class results fail, the code is shown and not Not in research', async () => {
    vi.mocked(api.getTracking).mockRejectedValue(new Error('x'));
    await render(<TracePage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'P-7K2M' })).toBeInTheDocument();
  });

  it('shows the lesson title under the heading from the assignments list, and nothing when it is missing', async () => {
    vi.mocked(api.getMyAssignments).mockResolvedValue({ assignments: [{ assignmentId: 'asg1', lessonTitle: 'Lesson 8: Labor and employment' }] } as never);
    const { unmount } = await render(<TracePage />);
    expect(await screen.findByText('Lesson 8: Labor and employment')).toBeInTheDocument();
    unmount();
    vi.mocked(api.getMyAssignments).mockResolvedValue({ assignments: [] });
    const { container } = await render(<TracePage />);
    await screen.findByRole('heading', { level: 1, name: 'Student 7' });
    expect(container.textContent).not.toMatch(/Lesson 8/);
  });

  it('shows the confidence flag badge in the card head only when the student has one', async () => {
    const { unmount } = await render(<TracePage />);
    await screen.findByRole('heading', { level: 1, name: 'Student 7' });
    expect(screen.getByText('Confident, but needs help')).toBeInTheDocument();
    unmount();
    params.id = 'att3';
    await render(<TracePage />);
    await screen.findByRole('heading', { level: 1, name: 'Student 3' });
    expect(screen.queryByText('Confident, but needs help')).toBeNull();
    expect(screen.queryByText('Unsure, but doing well')).toBeNull();
  });

  it('five task chips carry the task and the outcome wording, and the current one is marked', async () => {
    await render(<TracePage />);
    const group = await screen.findByRole('group', { name: 'Task' });
    expect(within(group).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Q1 Was wrong and stayed wrong',
      'Q2 Was right and stayed right',
      'Q4 Was right, then got it wrong',
      'Q5 Was wrong, then got it right',
    ]);
    const current = within(group).getByRole('link', { name: 'Q1 Was wrong and stayed wrong' });
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(within(group).getByRole('link', { name: 'Q2 Was right and stayed right' })).not.toHaveAttribute('aria-current');
    expect(within(group).getByRole('link', { name: 'Q2 Was right and stayed right' })).toHaveAttribute('href', '/t/attempts/att7/trace/Q2');
    expect(current).toHaveTextContent('Was wrong and stayed wrong');
  });

  it('a task not submitted yet is a disabled chip, not a link', async () => {
    await render(<TracePage />);
    const group = await screen.findByRole('group', { name: 'Task' });
    expect(within(group).queryByRole('link', { name: /Q3/ })).toBeNull();
    expect(within(group).getByText('Not answered yet')).toBeInTheDocument();
    expect(within(group).getByText('Q3').closest('[tabindex]')).toBeNull();
  });

  it('says Why it is wrong when the final answer is wrong, with the reason, and no second line when nothing changed', async () => {
    await render(<TracePage />);
    expect(await screen.findByText('Why it is wrong:')).toBeInTheDocument();
    expect(screen.getByText('The evidence says the opposite of the statement.')).toBeInTheDocument();
    expect(screen.queryByText(/Why the first answer/)).toBeNull();
  });

  it('says Why it is right, and adds the first answer reason on a second line when the two verdicts differ', async () => {
    vi.mocked(api.getTrace).mockResolvedValue(trace({ outcome: 'WRONG_RIGHT', finalVerdict: VERDICT_RIGHT }));
    await render(<TracePage />);
    expect(await screen.findByText('Why it is right:')).toBeInTheDocument();
    expect(screen.getByText('The evidence backs up the whole statement.')).toBeInTheDocument();
    expect(screen.getByText('Why the first answer was wrong:')).toBeInTheDocument();
    expect(screen.getByText('The evidence says the opposite of the statement.')).toBeInTheDocument();
  });

  it('a right answer made wrong says why the first answer was right', async () => {
    vi.mocked(api.getTrace).mockResolvedValue(trace({ outcome: 'RIGHT_WRONG', initialVerdict: VERDICT_RIGHT, finalVerdict: VERDICT_WRONG }));
    await render(<TracePage />);
    expect(await screen.findByText('Why it is wrong:')).toBeInTheDocument();
    expect(screen.getByText('Why the first answer was right:')).toBeInTheDocument();
  });

  it('shows the first answer, the Think-again question, and a final answer that says Same as before when unchanged', async () => {
    const { container } = await render(<TracePage />);
    expect(await screen.findByRole('heading', { level: 3, name: /^First answer, / })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'The “Think again” question they saw' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: /^Final answer, / })).toBeInTheDocument();
    expect(screen.getByText('Does Table 8.1 give the number of workers, or their share?')).toBeInTheDocument();
    expect(screen.getByText(/The evidence does not back up the statement/)).toBeInTheDocument();
    expect(screen.getAllByText('B. Fewer people work in farming.')).toHaveLength(1);
    expect(container.textContent).not.toMatch(/\(A2\)|\(E3\)/);
    expect(screen.getAllByText('Same as before')).toHaveLength(2);
    expect(screen.getAllByText('9 out of 10')).toHaveLength(2);
    expect(screen.getByText('No change')).toBeInTheDocument();
    expect(screen.queryByText('Changed')).toBeNull();
  });

  it('a changed answer shows its new wording marked Changed, and how sure moved', async () => {
    const base = trace();
    vi.mocked(api.getTrace).mockResolvedValue(
      trace({
        outcome: 'WRONG_RIGHT',
        finalVerdict: VERDICT_RIGHT,
        challenge: { ...base.challenge, studentChoice: 'REVISE' },
        after: { ...base.after, answer: { letter: 'A', authoringLabel: 'A1', text: 'The share falls.', changed: true }, confidenceAfter: 8 },
      }),
    );
    await render(<TracePage />);
    expect(await screen.findByText('A. The share falls.')).toBeInTheDocument();
    expect(screen.getAllByText('Changed')).toHaveLength(1);
    expect(screen.getByText('8 out of 10')).toBeInTheDocument();
    expect(screen.getByText('Was 9')).toBeInTheDocument();
  });

  it('a Q2 trace has no evidence row and no empty letters', async () => {
    params.slot = 'Q2';
    vi.mocked(api.getTrace).mockResolvedValue(
      trace({
        slot: 'Q2',
        before: { answer: { letter: '', authoringLabel: '', text: 'Trade > Cities' }, confidence: 7, lockedAt: '2026-10-31T03:31:00.000Z', relationLabel: '' },
        after: { answer: { letter: '', authoringLabel: '', text: 'Trade > Cities', changed: false }, confidenceBefore: 7, confidenceAfter: 7, submittedAt: '2026-10-31T03:34:00.000Z', relationLabel: '' },
      }),
    );
    await render(<TracePage />);
    expect(await screen.findByText('Trade > Cities')).toBeInTheDocument();
    expect(screen.queryByText('Evidence card')).toBeNull();
    expect(screen.queryByText('()')).toBeNull();
  });

  it('keeps the note that the trace does not show why a student changed their mind', async () => {
    await render(<TracePage />);
    expect(await screen.findByText(/does not show why the student changed their mind/)).toBeInTheDocument();
  });

  it('speaks Vietnamese too', async () => {
    await render(<TracePage />, 'vi');
    expect(await screen.findByRole('heading', { level: 1, name: 'Học sinh 7' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Q1 Sai từ đầu và vẫn sai' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('Vì sao sai:')).toBeInTheDocument();
  });
});
