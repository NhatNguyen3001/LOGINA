import type { ClassTrackingDTO } from '@logina/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TrackingPage } from '@/features/tracking/TrackingPage';
import * as api from '@/lib/api';
import { renderWithI18n } from './utils';

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  useParams: () => ({ id: 'asg1' }),
  /** A plain link with the route filled in, so a test can read where it goes. */
  Link: ({ children, to, params, ...rest }: { children: ReactNode; to: string; params?: Record<string, string> }) => (
    <a href={Object.entries(params ?? {}).reduce((path, [key, value]) => path.replace(`$${key}`, value), to)} {...rest}>{children}</a>
  ),
}));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<object>()),
  getTracking: vi.fn(),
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

  it('students who need follow-up are listed last, under their own heading, with their badge', async () => {
    await render(<TrackingPage />);
    const grid = await screen.findByRole('table', { name: 'Every student, every task' });
    const names = within(grid).getAllByRole('rowheader').map((cell) => cell.textContent);
    expect(names).toEqual(['Student 1', 'Student 3', 'Needs follow-up', 'Student 7', 'Student 9', 'Right at the end']);
    expect(within(grid).getByText('Confident, but needs help')).toBeInTheDocument();
    expect(within(grid).getByText('Unsure, but doing well')).toBeInTheDocument();
    expect(within(grid).getByRole('link', { name: 'Student 7' })).toHaveAttribute('href', '/t/attempts/att7/trace/Q1');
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
    expect(tip).toHaveTextContent('The reason is not backed by the material.');
    expect(tip).toHaveTextContent('How sure at the end: 9 out of 10');
  });

  it('a square that ended right has no reason line in its tooltip', async () => {
    await render(<TrackingPage />);
    const right = await screen.findByRole('link', { name: 'Student 3, Q1, Was wrong, then got it right' });
    act(() => right.focus());
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('Was wrong, then got it right');
    expect(tip).not.toHaveTextContent('The evidence');
    expect(tip).toHaveTextContent('How sure at the end: 6 out of 10');
  });

  it('the most common mistake leads to the Common mistakes tab', async () => {
    await render(<TrackingPage />);
    const top = await screen.findByRole('button', { name: /Most common mistake/ });
    expect(top).toHaveTextContent('Q3: The reason is not backed by the material (2 students)');
    expect(top).toHaveTextContent('See all 4 mistakes');
    fireEvent.click(top);
    expect(screen.getByRole('tab', { name: /Common mistakes/ })).toHaveAttribute('aria-selected', 'true');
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
