import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LessonTable, MeDTO, Q2TaskBody, Q3TaskBody, Q4TaskBody, Q5TaskBody, StudentTaskDTO } from '@logina/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Q2Editor } from '@/features/student/editors';
import { LessonBox } from '@/features/student/material/LessonBox';
import { TaskRunner } from '@/features/student/TaskRunner';
import * as api from '@/lib/api';
import { renderWithI18n } from './utils';

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  useNavigate: () => vi.fn(),
  useParams: () => ({ id: 'att1', slot: 'Q1' }),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<object>()),
  getStudentTask: vi.fn(),
  getMyAssignments: vi.fn(async () => ({ assignments: [] })),
  saveDraft: vi.fn(async () => ({ ok: true })),
  getChallenge: vi.fn(),
  getMe: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ ensureSession: vi.fn(async () => {}), idToken: vi.fn(async () => 't'), renewSession: vi.fn(async () => {}) }));

const me = { uid: 'u', role: 'demo', displayName: 'x', schoolId: 's', classIds: [], uiLocale: 'en', demoMenu: true, consentRequired: false, researchEnabled: true, currentConsentVersion: 'v' } as unknown as MeDTO;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getMe).mockResolvedValue(me);
});

const TABLE: LessonTable = {
  caption: 'Employed workers by sector (%)',
  columns: ['2010', '2021'],
  rows: [
    { label: 'Agriculture', values: [49.5, 29.1] },
    { label: 'Industry', values: [21, 33.1] },
    { label: 'Services', values: [29.5, 37.8] },
  ],
  sourceRef: 'Table 8.1',
};

const bar = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

describe('Q1 chart', () => {
  it('draws one bar per row and switching the column changes the shown values', async () => {
    await renderWithI18n(<LessonBox slot="Q1" body={{ material: { table: TABLE } }} />);
    expect(screen.getByRole('heading', { name: 'From the lesson' })).toBeInTheDocument();
    const bars = within(screen.getByRole('list', { name: 'Employed workers by sector (%)' })).getAllByRole('button');
    expect(bars).toHaveLength(3);
    expect(screen.getByRole('button', { name: '2010' })).toHaveAttribute('aria-pressed', 'true');
    expect(bar('Agriculture')).toHaveTextContent('49.5%');
    fireEvent.click(screen.getByRole('button', { name: '2021' }));
    expect(screen.getByRole('button', { name: '2021' })).toHaveAttribute('aria-pressed', 'true');
    expect(bar('Agriculture')).toHaveTextContent('29.1%');
    expect(bar('Industry')).toHaveTextContent('33.1%');
    expect(screen.getByText(/Source: Table 8\.1/)).toBeInTheDocument();
  });

  it('the thin marker names the other column and its figure', async () => {
    await renderWithI18n(<LessonBox slot="Q1" body={{ material: { table: TABLE } }} />);
    expect(bar('Industry')).toHaveTextContent('2021: 33.1%');
  });

  it('selecting a bar says both figures and the change in a polite live region', async () => {
    await renderWithI18n(<LessonBox slot="Q1" body={{ material: { table: TABLE } }} />);
    const say = document.querySelector('[aria-live="polite"]')!;
    expect(say).toHaveTextContent('Select a bar to compare 2010 with 2021.');
    fireEvent.click(bar('Agriculture'));
    expect(say).toHaveTextContent('Agriculture: 49.5% in 2010, 29.1% in 2021. Down 20.4 points.');
    expect(bar('Agriculture')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(bar('Services'));
    expect(say).toHaveTextContent('Services: 29.5% in 2010, 37.8% in 2021. Up 8.3 points.');
  });

  it('uses the page language for numbers, and bare numbers when the caption has no %', async () => {
    const table: LessonTable = { caption: 'Workers, thousands', columns: ['A', 'B'], rows: [{ label: 'North', values: [12, 15] }, { label: 'South', values: [9, 9] }], sourceRef: 'p. 3' };
    await renderWithI18n(<LessonBox slot="Q1" body={{ material: { table } }} />);
    fireEvent.click(bar('North'));
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('North: 12 in A, 15 in B. Up 3.');
    fireEvent.click(bar('South'));
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('No change.');
  });

  it('writes a decimal comma in Vietnamese and never prints -0', async () => {
    const table: LessonTable = { ...TABLE, rows: [{ label: 'A', values: [49.5, 29.1] }, { label: 'B', values: [-0.001, 0.002] }] };
    await renderWithI18n(<LessonBox slot="Q1" body={{ material: { table } }} />, { lang: 'vi' });
    expect(bar('A')).toHaveTextContent('49,50%');
    expect(bar('B')).toHaveTextContent('0,00%');
    expect(document.body.textContent).not.toContain('-0');
  });

  it('works out the change from the shown figures, so the words never disagree with them', async () => {
    const table: LessonTable = { ...TABLE, rows: [{ label: 'A', values: [29.144, 29.136] }, { label: 'B', values: [10.004, 10.156] }] };
    await renderWithI18n(<LessonBox slot="Q1" body={{ material: { table } }} />);
    fireEvent.click(bar('A'));
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('A: 29.14% in 2010, 29.14% in 2021. No change.');
    fireEvent.click(bar('B'));
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('B: 10.00% in 2010, 10.16% in 2021. Up 0.16 points.');
  });

  it('shows up to 2 decimals when the table has them, in the page language', async () => {
    const table: LessonTable = { ...TABLE, rows: [{ label: 'A', values: [12.25, 3.5] }, { label: 'B', values: [1, 2] }] };
    await renderWithI18n(<LessonBox slot="Q1" body={{ material: { table } }} />, { lang: 'vi' });
    expect(bar('A')).toHaveTextContent('12,25%');
    fireEvent.click(bar('A'));
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('12,25%');
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('3,50%');
  });

  it('with more than two columns shows them all and marks the column before', async () => {
    const table: LessonTable = { ...TABLE, columns: ['2000', '2010', '2021'], rows: [{ label: 'A', values: [60, 49.5, 29.1] }, { label: 'B', values: [10, 21, 33.1] }] };
    await renderWithI18n(<LessonBox slot="Q1" body={{ material: { table } }} />);
    expect(screen.getAllByRole('button', { name: /^20\d\d$/ })).toHaveLength(3);
    expect(bar('A')).toHaveTextContent('2010: 49.5%');
    fireEvent.click(screen.getByRole('button', { name: '2021' }));
    expect(bar('A')).toHaveTextContent('2010: 49.5%');
    fireEvent.click(bar('A'));
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('A: 49.5% in 2010, 29.1% in 2021. Down 20.4 points.');
  });
});

describe('the box on the task page', () => {
  const q1 = (over: Partial<StudentTaskDTO> = {}) =>
    ({ slot: 'Q1', submittedSlots: [], phase: 'REASON', stem: 'Which statement?', draftArtifact: null, answers: [{ id: 'a1', text: 'First statement' }], evidence: [{ id: 'e1', text: 'Card one' }], ...over }) as StudentTaskDTO;
  const render = (ui: React.ReactElement) => renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

  it('a task with no material shows no box and keeps the normal width', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1());
    const { container } = await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Continue →' });
    expect(screen.queryByText('From the lesson')).toBeNull();
    expect(container.querySelector('main')).not.toHaveClass('fl-wide');
  });

  it('a task with material shows the box beside a wide page', async () => {
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ taskBody: { material: { table: TABLE } } } as Partial<StudentTaskDTO>));
    const { container } = await render(<TaskRunner />);
    await screen.findByRole('button', { name: 'Continue →' });
    expect(screen.getByRole('heading', { name: 'From the lesson' })).toBeInTheDocument();
    expect(container.querySelector('main')).toHaveClass('fl-wide');
  });

  it('the same box shows while the student thinks again', async () => {
    vi.mocked(api.getChallenge).mockResolvedValue({ deliveryId: 'd', message: 'Look again.', lockedSummary: { answerText: 'First statement', evidenceText: 'Card one', confidence: 7 } });
    vi.mocked(api.getStudentTask).mockResolvedValue(q1({ phase: 'CHALLENGED', initialArtifact: { slot: 'Q1', answerId: 'a1', evidenceId: 'e1' }, initialConfidence: 7, taskBody: { material: { table: TABLE } } } as Partial<StudentTaskDTO>));
    await render(<TaskRunner />);
    await screen.findByText('Look again.');
    expect(screen.getByRole('heading', { name: 'From the lesson' })).toBeInTheDocument();
  });
});

describe('Q2 lesson lines on the cards', () => {
  const body: Q2TaskBody = {
    basis: 'b',
    cards: [
      { cardId: 'k1', text: 'One', sourceLine: 'Cities grow and draw workers from rural areas.', keyPhrase: 'draw workers from rural areas', ask: 'New jobs, or moving people?' },
      { cardId: 'k2', text: 'Two', sourceLine: 'Factories create more jobs.', keyPhrase: 'create more jobs', ask: 'New jobs?' },
    ],
  };

  it('a card turns over and back by keyboard, and shows the marked words and the question', async () => {
    const user = userEvent.setup();
    const { container } = await renderWithI18n(<Q2Editor body={body} value={{ slot: 'Q2', orderedCardIds: ['k1', 'k2'] }} onChange={() => {}} />);
    screen.getByRole('button', { name: 'See the lesson line: One' }).focus();
    await user.keyboard('{Enter}');
    const mark = container.querySelector('mark')!;
    expect(mark).toHaveTextContent('draw workers from rural areas');
    expect(screen.getByText('New jobs, or moving people?')).toBeVisible();
    const back = screen.getByRole('button', { name: 'Turn back: One' });
    expect(back).toHaveFocus();
    await user.keyboard(' ');
    expect(screen.getByRole('button', { name: 'See the lesson line: One' })).toHaveFocus();
    expect(screen.getByText('Read')).toBeInTheDocument();
  });

  it('the hidden face is inert, and the Turn back button is described by the lesson line', async () => {
    await renderWithI18n(<Q2Editor body={body} value={{ slot: 'Q2', orderedCardIds: ['k1', 'k2'] }} onChange={() => {}} />);
    const card = screen.getByRole('button', { name: 'See the lesson line: One' }).closest('.fl-flip-in')!;
    expect(card.querySelector('.fl-back')).toHaveAttribute('inert');
    expect(card.querySelector('.fl-front')).not.toHaveAttribute('inert');
    fireEvent.click(screen.getByRole('button', { name: 'See the lesson line: One' }));
    expect(card.querySelector('.fl-front')).toHaveAttribute('inert');
    expect(card.querySelector('.fl-back')).not.toHaveAttribute('inert');
    const back = screen.getByRole('button', { name: 'Turn back: One' });
    expect(back).toHaveAccessibleDescription(/Cities grow and draw workers from rural areas\./);
    expect(back).toHaveAccessibleDescription(/New jobs, or moving people\?/);
  });

  it('step 1 is done once every card was turned, and the move buttons still work on a turned card', async () => {
    const onChange = vi.fn();
    await renderWithI18n(<Q2Editor body={body} value={{ slot: 'Q2', orderedCardIds: ['k1', 'k2'] }} onChange={onChange} />);
    const step1 = screen.getByText('Turn each card over.').closest('li')!;
    expect(step1).not.toHaveTextContent('Done');
    fireEvent.click(screen.getByRole('button', { name: 'See the lesson line: One' }));
    expect(step1).not.toHaveTextContent('Done');
    fireEvent.click(screen.getByRole('button', { name: 'See the lesson line: Two' }));
    expect(step1).toHaveTextContent('Done');
    const step2 = screen.getByText('Put them in order.').closest('li')!;
    expect(step2).not.toHaveTextContent('Done');
    fireEvent.click(screen.getByRole('button', { name: 'Move Two up' }));
    expect(onChange).toHaveBeenCalledWith({ slot: 'Q2', orderedCardIds: ['k2', 'k1'] });
    expect(step2).toHaveTextContent('Done');
  });

  it('shows the end labels only when a card has a lesson line', async () => {
    const { unmount } = await renderWithI18n(<Q2Editor body={body} value={{ slot: 'Q2', orderedCardIds: ['k1', 'k2'] }} onChange={() => {}} />);
    expect(screen.getByText('Top of your ranking')).toBeInTheDocument();
    expect(screen.getByText('Bottom of your ranking')).toBeInTheDocument();
    unmount();
    await renderWithI18n(<Q2Editor body={{ basis: 'b', cards: [{ cardId: 'k1', text: 'One' }, { cardId: 'k2', text: 'Two' }] }} value={{ slot: 'Q2', orderedCardIds: ['k1', 'k2'] }} onChange={() => {}} />);
    expect(screen.queryByText('Top of your ranking')).toBeNull();
    expect(screen.queryByRole('button', { name: /See the lesson line/ })).toBeNull();
  });
});

describe('Q3 gains and costs', () => {
  const body: Q3TaskBody = {
    options: [{ optionId: 'o1', text: 'Move', gains: ['Pays more'] }, { optionId: 'o2', text: 'Stay' }],
    tradeOffs: [
      { tradeOffId: 't1', optionId: 'o1', text: 'Far from family', reasons: [] },
      { tradeOffId: 't2', optionId: 'o1', text: 'High costs', reasons: [] },
      { tradeOffId: 't3', optionId: 'o2', text: 'Lower income', reasons: [] },
    ],
  };

  it('tallies count up as tiles turn over, and a tile stays open', async () => {
    await renderWithI18n(<LessonBox slot="Q3" body={body} />);
    expect(screen.getByText('Gains 0 of 1')).toBeInTheDocument();
    expect(screen.getByText('Costs 0 of 2')).toBeInTheDocument();
    expect(screen.getByText('Costs 0 of 1')).toBeInTheDocument();
    expect(screen.queryByText('Pays more')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /^Gain/ })[0]!);
    expect(screen.getByText('Pays more')).toBeInTheDocument();
    expect(screen.getByText('Gains 1 of 1')).toBeInTheDocument();
    const cost = screen.getAllByRole('button', { name: /^Cost/ })[0]!;
    fireEvent.click(cost);
    fireEvent.click(cost);
    expect(screen.getByText('Costs 1 of 2')).toBeInTheDocument();
  });
});

describe('Q4 checks', () => {
  const body: Q4TaskBody = {
    frame: 'x [s1]',
    slots: [{ slotId: 's1', label: 'one' }],
    cards: [{ cardId: 'c1', text: 'card' }],
    checks: [
      { checkId: 'h1', text: 'Share of farm workers', inLesson: true, note: 'Table 8.1.' },
      { checkId: 'h2', text: 'Farm output', inLesson: false, note: 'No figures.' },
      { checkId: 'h3', text: 'Total workers', inLesson: false, note: 'Shares only.' },
    ],
  };

  it('counters count up and a turned tile names its state', async () => {
    await renderWithI18n(<LessonBox slot="Q4" body={body} />);
    expect(screen.getByText('In the lesson: 0')).toBeInTheDocument();
    expect(screen.getByText('Not in the lesson: 0')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Share of farm workers/ }));
    expect(screen.getByText('In the lesson: 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Share of farm workers/ })).toHaveAccessibleName(/In the lesson.*Table 8\.1\./);
    fireEvent.click(screen.getByRole('button', { name: /^Farm output/ }));
    expect(screen.getByText('Not in the lesson: 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Farm output/ })).toHaveAccessibleName(/Not in the lesson/);
  });
});

describe('Q5 facts', () => {
  const body: Q5TaskBody = {
    instructions: 'i',
    maxCharsPerField: 120,
    starters: [],
    facts: [{ factId: 'f1', text: 'First fact.' }, { factId: 'f2', text: 'Second fact.' }, { factId: 'f3', text: 'Third fact.' }],
  };

  it('Next, Back and a dot move through the facts', async () => {
    await renderWithI18n(<LessonBox slot="Q5" body={body} />);
    expect(screen.getByText('Fact 1 of 3')).toBeInTheDocument();
    expect(screen.getByText('First fact.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next fact' }));
    expect(screen.getByText('Second fact.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('First fact.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go to fact 3' }));
    expect(screen.getByText('Fact 3 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to fact 3' })).toHaveAttribute('aria-current', 'true');
  });

  it('hides Back and Next with one fact', async () => {
    await renderWithI18n(<LessonBox slot="Q5" body={{ ...body, facts: [{ factId: 'f1', text: 'Only fact.' }] }} />);
    expect(screen.getByText('Only fact.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next fact' })).toBeNull();
  });
});

describe('no box without material and no counters', () => {
  it('renders nothing for a body with no material', async () => {
    const { container } = await renderWithI18n(
      <>
        <LessonBox slot="Q1" body={{}} />
        <LessonBox slot="Q3" body={{ options: [{ optionId: 'o1', text: 'x' }], tradeOffs: [] }} />
        <LessonBox slot="Q3" body={{ options: [{ optionId: 'o1', text: 'x' }], tradeOffs: [{ tradeOffId: 't1', optionId: 'o1', text: 'Costs more', reasons: [] }] }} />
        <LessonBox slot="Q3" body={{ options: [{ optionId: 'o1', text: 'x' }], tradeOffs: [{ tradeOffId: 't1', optionId: 'o1', text: 'Costs more', reasons: [] }] }} readOnly />
        <LessonBox slot="Q4" body={{ frame: '', slots: [], cards: [] }} />
        <LessonBox slot="Q5" body={{ instructions: '', maxCharsPerField: 120, starters: [] }} />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('no text says "Looked at" anywhere', async () => {
    const { container } = await renderWithI18n(
      <>
        <LessonBox slot="Q1" body={{ material: { table: TABLE } }} />
        <LessonBox slot="Q5" body={{ instructions: '', maxCharsPerField: 120, starters: [], facts: [{ factId: 'f', text: 'x' }] }} />
      </>,
    );
    fireEvent.click(bar('Agriculture'));
    expect(container.textContent).not.toMatch(/Looked at/i);
    const en = JSON.stringify((await import('@/locales/en.json')).default);
    expect(en).not.toMatch(/Looked at/i);
  });
});

describe('read-only, for "See why" and the teacher', () => {
  const q2: Q2TaskBody = {
    basis: 'b',
    cards: [
      { cardId: 'k1', text: 'One', sourceLine: 'Cities grow and draw workers from rural areas.', keyPhrase: 'draw workers from rural areas', ask: 'New jobs, or moving people?' },
      { cardId: 'k2', text: 'Two', sourceLine: 'Factories create more jobs.', keyPhrase: 'create more jobs' },
      { cardId: 'k3', text: 'Three' },
    ],
  };
  const q3: Q3TaskBody = {
    options: [{ optionId: 'o1', text: 'Move', gains: ['Pays more'] }, { optionId: 'o2', text: 'Stay' }],
    tradeOffs: [
      { tradeOffId: 't1', optionId: 'o1', text: 'Far from family', reasons: [] },
      { tradeOffId: 't3', optionId: 'o2', text: 'Lower income', reasons: [] },
    ],
  };
  const q4: Q4TaskBody = {
    frame: 'x [s1]',
    slots: [{ slotId: 's1', label: 'one' }],
    cards: [{ cardId: 'c1', text: 'card' }],
    checks: [
      { checkId: 'h1', text: 'Share of farm workers', inLesson: true, note: 'Table 8.1.' },
      { checkId: 'h2', text: 'Farm output', inLesson: false, note: 'No figures.' },
      { checkId: 'h3', text: 'Total workers', inLesson: false, note: 'Shares only.' },
    ],
  };
  const q5: Q5TaskBody = { instructions: 'i', maxCharsPerField: 120, starters: [], facts: [{ factId: 'f1', text: 'First fact.' }, { factId: 'f2', text: 'Second fact.' }, { factId: 'f3', text: 'Third fact.' }] };

  it('Q1 keeps the chart and its column switch', async () => {
    await renderWithI18n(<LessonBox slot="Q1" body={{ material: { table: TABLE } }} readOnly />);
    expect(screen.getByRole('heading', { name: 'From the lesson' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '2021' }));
    expect(bar('Agriculture')).toHaveTextContent('29.1%');
  });

  it('Q2 lists every lesson line open, with the key phrase marked and no ranking controls', async () => {
    const { container } = await renderWithI18n(<LessonBox slot="Q2" body={q2} readOnly />);
    expect(screen.getByRole('heading', { name: 'From the lesson' })).toBeInTheDocument();
    expect([...container.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['draw workers from rural areas', 'create more jobs']);
    expect(screen.getByText('New jobs, or moving people?')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByText('Turn each card over.')).toBeNull();
  });

  it('Q3 shows every gain and cost open, with no tallies, hints or buttons', async () => {
    await renderWithI18n(<LessonBox slot="Q3" body={q3} readOnly />);
    for (const text of ['Pays more', 'Far from family', 'Lower income']) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'A. Move' })).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByText(/Gains \d+ of/)).toBeNull();
    expect(screen.queryByText(/Costs \d+ of/)).toBeNull();
    expect(screen.queryByText(/Each tile hides/)).toBeNull();
  });

  it('Q4 shows every check turned, with its label and note, and no counters', async () => {
    await renderWithI18n(<LessonBox slot="Q4" body={q4} readOnly />);
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(/Share of farm workers.*In the lesson.*Table 8\.1\./);
    expect(items[1]).toHaveTextContent(/Farm output.*Not in the lesson.*No figures\./);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByText(/In the lesson: \d/)).toBeNull();
    expect(screen.queryByText(/Turn over each tile/)).toBeNull();
  });

  it('Q5 lists every fact, with no deck to move through', async () => {
    await renderWithI18n(<LessonBox slot="Q5" body={q5} readOnly />);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['First fact.', 'Second fact.', 'Third fact.']);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByText(/Fact \d of/)).toBeNull();
  });
});

describe('style rules', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/components.css'), 'utf8');

  it('only a tile found in the lesson gets the stamp; a missing one only shakes', () => {
    const rules = css.split(/\r?\n/).filter((line) => line.includes('fl-stamp') && !line.startsWith('@keyframes'));
    expect(rules).toHaveLength(1);
    const selectors = rules[0]!.trim().split('{')[0]!.split(',');
    for (const selector of selectors) expect(selector).toMatch(/\.fl-(has|gain|cost)\.open/);
  });

  it('the fact dots are at least 24px wide everywhere', () => {
    const rule = css.match(/\.fl-dot\{[^}]*\}/)![0];
    expect(Number(rule.match(/width:(\d+)px/)![1])).toBeGreaterThanOrEqual(24);
  });

  it('read-only tiles do not play the turning animation', () => {
    expect(css).toMatch(/\.fl-still[^{]*\{[^}]*animation:none/);
  });
});
