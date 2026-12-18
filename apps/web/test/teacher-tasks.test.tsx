import { hasUnsavedText } from '@/lib/unsaved';
import type { ClassTrackingDTO, LessonDTO, TaskApprovalDTO, TasksOverviewDTO, TeacherTaskPreviewDTO } from '@logina/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PairGrid } from '@/components/logina/PairGrid';
import { ApprovePage } from '@/features/approve/ApprovePage';
import { AssignPage } from '@/features/approve/AssignPage';
import { SourceEditPage } from '@/features/source/SourceEditPage';
import { LogicPage } from '@/features/tasks/LogicPage';
import { PreviewPage } from '@/features/tasks/PreviewPage';
import { TasksPage } from '@/features/tasks/TasksPage';
import { TrackingPage } from '@/features/tracking/TrackingPage';
import * as api from '@/lib/api';
import { renderWithI18n } from './utils';

const navigate = vi.fn();
const params = { id: 'l1', slot: 'Q1' };
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  useNavigate: () => navigate,
  useParams: () => params,
  Link: ({ children, to, ...rest }: { children: React.ReactNode; to: string; 'aria-label'?: string }) => <a href={to} aria-label={rest['aria-label']}>{children}</a>,
}));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<object>()),
  getMe: vi.fn(async () => ({ demoMenu: false, uiLocale: 'en' })),
  getLesson: vi.fn(),
  getTasks: vi.fn(),
  getPreview: vi.fn(),
  getMyAssignments: vi.fn(async () => ({ assignments: [] })),
  getJob: vi.fn(),
  chooseSufficiency: vi.fn(),
  getChallenges: vi.fn(),
  tryCase: vi.fn(),
  sendEdit: vi.fn(),
  rerunTask: vi.fn(),
  redraftTask: vi.fn(),
  getApproval: vi.fn(),
  retryTranslation: vi.fn(),
  editTranslation: vi.fn(),
  approveTask: vi.fn(),
  sendDisposition: vi.fn(async () => ({ ok: true })),
  assignLesson: vi.fn(),
  getClass: vi.fn(async () => ({ id: 'c', name: '12A3' })),
  getSourceDraft: vi.fn(),
  getTracking: vi.fn(),
  getLogicReview: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ ensureSession: vi.fn(async () => {}), idToken: vi.fn(async () => 't'), renewSession: vi.fn(async () => {}) }));

const render = (ui: React.ReactElement) =>
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

const overview = (q4: Partial<TasksOverviewDTO['slots'][number]> = {}): TasksOverviewDTO => ({
  slots: (['Q1', 'Q2', 'Q3', 'Q4', 'Q5'] as const).map((slot) => ({
    slot,
    progress: 'READY',
    taskType: 'JUDGMENT_EVIDENCE',
    sufficiency: 'SUFFICIENT',
    sufficiencyNote: `Note ${slot}`,
    sourceRefs: ['p. 8'],
    draftStatus: 'MACHINE_PASS',
    ...(slot === 'Q4' ? q4 : {}),
  })) as TasksOverviewDTO['slots'],
});

const preview = (over: Partial<TeacherTaskPreviewDTO> = {}) =>
  ({
    draftId: 'd1',
    draftVersion: 3,
    status: 'REVIEW_REQUIRED',
    questionStem: 'Which statement?',
    answers: [{ id: 'A1', text: 'First', teacherLabel: 'Correct', sourceAnchor: 'p. 8' }, { id: 'A2', text: 'Second', teacherLabel: 'Wrong', sourceAnchor: 'p. 8' }],
    evidence: [{ id: 'E1', text: 'Card', teacherLabel: 'Full', relationNote: 'covers both', sourceAnchor: 'p. 8' }],
    exampleChallenges: [{ label: 'TN1', purpose: 'Direction', whenShown: 'When wrong', message: 'Look again.' }],
    gates: [{ gateId: 'QG1', status: 'PASS', explanationForTeacher: 'Fine' }],
    structureChecks: [{ label: '4 statements', status: 'PASS' }],
    blockers: 0,
    previewHash: 'h',
    candidateSetVersion: 1,
    canApprove: true,
    ...over,
  }) as TeacherTaskPreviewDTO;

const approvalTask = (slot: string, over: Partial<TaskApprovalDTO['tasks'][number]> = {}) =>
  ({ slot, status: 'MACHINE_PASS', gatesSummary: { aggregate: 'MACHINE_PASS', gates: [] }, draftVersion: 3, previewHash: 'h', candidateSetVersion: 1, missingAltTextRefs: [], changesSinceLastPreview: [], decisionsNeeded: [], acceptedWarning: false, ...over }) as TaskApprovalDTO['tasks'][number];

beforeEach(() => {
  vi.clearAllMocks();
  params.id = 'l1';
  params.slot = 'Q1';
  vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', title: 'Lesson 8', version: 5, primaryClassId: 'c', currentTaskDraftIds: {} } as unknown as LessonDTO);
  vi.mocked(api.getTasks).mockResolvedValue(overview());
  vi.mocked(api.getPreview).mockResolvedValue(preview());
});

describe('loading', () => {
  it('Tasks shows a skeleton, not an empty table, while it loads', async () => {
    vi.mocked(api.getTasks).mockImplementation(() => new Promise(() => {}));
    await render(<TasksPage />);
    expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('T6', () => {
  it('lists five tasks with sufficiency and source refs', async () => {
    await render(<TasksPage />);
    expect(await screen.findByText('Note Q3')).toBeInTheDocument();
    expect(screen.getAllByText('Page 8')).toHaveLength(5);
  });

  it('an uncertain Q4 shows three choices and only Q4 paused', async () => {
    vi.mocked(api.getTasks).mockResolvedValue(overview({ sufficiency: 'UNCERTAIN', draftStatus: null }));
    await render(<TasksPage />);
    expect(await screen.findByText('Q4 needs your decision')).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.getAllByText('Paused, waiting for you')).toHaveLength(1);
  });

  it('Approval 2 opens once all five drafts are ready', async () => {
    await render(<TasksPage />);
    expect(await screen.findByRole('link', { name: 'Go to Approval 2' })).toBeInTheDocument();
    expect(screen.queryByText(/once all 5 drafts are ready/)).toBeNull();
  });

  it('Approval 2 stays closed and says why while a draft is missing', async () => {
    vi.mocked(api.getTasks).mockResolvedValue(overview({ sufficiency: 'UNCERTAIN', draftStatus: null }));
    await render(<TasksPage />);
    expect(await screen.findByRole('button', { name: 'Go to Approval 2' })).toBeDisabled();
    expect(screen.queryByRole('link', { name: 'Go to Approval 2' })).toBeNull();
    expect(screen.getByText(/once all 5 drafts are ready/)).toBeInTheDocument();
  });

  it('Approval 2 stays closed while a job runs, even with five drafts', async () => {
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', version: 5, aiMode: 'LIVE', activeJobId: 'j' } as unknown as LessonDTO);
    vi.mocked(api.getJob).mockResolvedValue({ id: 'j', type: 'GENERATE', status: 'RUNNING', steps: [] });
    await render(<TasksPage />);
    expect(await screen.findByRole('button', { name: 'Go to Approval 2' })).toBeDisabled();
  });

  it('source locations read as pages and paragraphs, and internal IDs are left out', async () => {
    const slots = overview().slots.map((slot) => ({ ...slot, sourceRefs: ['p1-4 · t2-1 · se_c1_0 · Table 8.1'] }));
    vi.mocked(api.getTasks).mockResolvedValue({ slots });
    await render(<TasksPage />);
    await screen.findAllByText('Page 1, paragraph 4');
    const first = document.querySelector('.src-refs')!;
    expect([...first.querySelectorAll('.src-chip')].map((chip) => chip.textContent)).toEqual(['Page 1, paragraph 4', 'Page 2, table 1', 'Table 8.1']);
    expect(first).toHaveTextContent(/^Source/);
    expect(first.textContent).not.toContain('·');
  });

  it('Vietnamese source notes are spelled out too', async () => {
    const slots = overview().slots.map((slot) => ({ ...slot, sourceRefs: ['Bảng 8.1 · tr. 8 đoạn 2 · tr. 9', 'tr. 8–9'] }));
    vi.mocked(api.getTasks).mockResolvedValue({ slots });
    await renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TasksPage /></QueryClientProvider>, { lang: 'vi' });
    await screen.findAllByText('Bảng 8.1');
    const chips = [...document.querySelector('.src-refs')!.querySelectorAll('.src-chip')].map((chip) => chip.textContent);
    expect(chips).toEqual(['Bảng 8.1', 'Trang 8, đoạn 2', 'Trang 9', 'Trang 8–9']);
  });

  it('short source notes are spelled out, and a bare page joins the place on it', async () => {
    const slots = overview().slots.map((slot) => ({ ...slot, sourceRefs: ['Table 8.1 · p. 8 para. 2 · p. 9', 'p. 8 · Section 2', 'pp. 8–9', 'p. 9 · paras. 2–3'] }));
    vi.mocked(api.getTasks).mockResolvedValue({ slots });
    await render(<TasksPage />);
    await screen.findAllByText('Table 8.1');
    const chips = [...document.querySelector('.src-refs')!.querySelectorAll('.src-chip')].map((chip) => chip.textContent);
    expect(chips).toEqual(['Table 8.1', 'Page 8, paragraph 2', 'Page 9', 'Page 8, Section 2', 'Pages 8–9', 'Page 9, paragraphs 2–3']);
  });

  it('while a job runs, an undrafted task says Drafting and the page says how long it can take', async () => {
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', version: 5, aiMode: 'LIVE', activeJobId: 'j' } as unknown as LessonDTO);
    vi.mocked(api.getJob).mockResolvedValue({ id: 'j', type: 'GENERATE', status: 'RUNNING', steps: [] });
    vi.mocked(api.getTasks).mockResolvedValue(overview({ sufficiency: null, draftStatus: null, progress: 'DRAFTING' }));
    await render(<TasksPage />);
    expect(await screen.findByText('Drafting…')).toBeInTheDocument();
    expect(await screen.findByText(/up to 15 minutes/)).toBeInTheDocument();
    expect(screen.queryByText('Paused, waiting for you')).toBeNull();
  });

  it('while a job runs, each task shows its own step and the running time', async () => {
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', version: 5, aiMode: 'LIVE', activeJobId: 'j' } as unknown as LessonDTO);
    vi.mocked(api.getJob).mockResolvedValue({ id: 'j', type: 'GENERATE', status: 'RUNNING', steps: [], startedAt: new Date(Date.now() - 125_000).toISOString() });
    const slots = overview().slots.map((slot, index) => ({ ...slot, progress: (['READY', 'TRANSLATING', 'CHECKING', 'DRAFTING', 'FAILED'] as const)[index]!, draftStatus: index === 3 ? null : slot.draftStatus }));
    vi.mocked(api.getTasks).mockResolvedValue({ slots });
    await render(<TasksPage />);
    expect(await screen.findByText('Translating…')).toBeInTheDocument();
    expect(screen.getByText('Checking…')).toBeInTheDocument();
    expect(screen.getByText('Drafting…')).toBeInTheDocument();
    expect(screen.getByText('Could not finish')).toBeInTheDocument();
    expect(await screen.findByText(/2 min 5 s/)).toBeInTheDocument();
    expect(screen.queryByText(/close this tab/)).toBeNull();
  });

  it('a task that could not finish still shows after the job ends', async () => {
    const slots = overview().slots.map((slot, index) => ({ ...slot, progress: index === 1 ? ('FAILED' as const) : ('READY' as const) }));
    vi.mocked(api.getTasks).mockResolvedValue({ slots });
    await render(<TasksPage />);
    expect(await screen.findByText('Could not finish')).toBeInTheDocument();
  });

  it('a job that timed out says so, and the unfinished task can be regenerated', async () => {
    vi.mocked(api.getLesson).mockResolvedValueOnce({ id: 'l1', version: 5, aiMode: 'LIVE', activeJobId: 'j' } as unknown as LessonDTO);
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', version: 6, aiMode: 'LIVE' } as unknown as LessonDTO);
    vi.mocked(api.getJob).mockResolvedValue({ id: 'j', type: 'GENERATE', status: 'TIMED_OUT', steps: [], errorCode: 'TIMED_OUT' });
    vi.mocked(api.getTasks).mockResolvedValue(overview({ sufficiency: null, draftStatus: null }));
    await render(<TasksPage />);
    expect(await screen.findByText(/took too long/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Regenerate Q4 with this choice' })).toBeInTheDocument();
    expect(screen.getByText('Paused, waiting for you')).toBeInTheDocument();
    expect(screen.getByText('Not checked')).toBeInTheDocument();
  });

  it('Approval 2 stays locked while a task could not finish', async () => {
    const slots = overview().slots.map((slot) => (slot.slot === 'Q2' ? { ...slot, progress: 'FAILED' as const, draftStatus: 'VALIDATING' as const } : slot));
    vi.mocked(api.getTasks).mockResolvedValue({ slots });
    await render(<TasksPage />);
    expect(await screen.findByText('Could not finish')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to Approval 2' })).toBeDisabled();
  });

  it('a task that could not finish has its own Try again', async () => {
    const failed = { Q1: { draftStatus: 'FAILED' as const }, Q2: { draftStatus: null }, Q3: { draftStatus: 'MACHINE_PASS' as const } };
    const slots = overview().slots.map((slot) => (slot.slot in failed ? { ...slot, progress: 'FAILED' as const, ...failed[slot.slot as keyof typeof failed] } : slot));
    vi.mocked(api.getTasks).mockResolvedValue({ slots });
    vi.mocked(api.rerunTask).mockResolvedValue({ id: 'j1' } as never);
    vi.mocked(api.redraftTask).mockResolvedValue({ id: 'j2' } as never);
    vi.mocked(api.retryTranslation).mockResolvedValue({ id: 'j3' } as never);
    await render(<TasksPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again Q1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again Q2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again Q3' }));
    await waitFor(() => expect(api.rerunTask).toHaveBeenCalledWith('l1', 'Q1', expect.any(String)));
    expect(api.redraftTask).toHaveBeenCalledWith('l1', 'Q2', expect.any(String));
    expect(api.retryTranslation).toHaveBeenCalledWith('l1', 'Q3', expect.any(String));
    expect(screen.queryByRole('button', { name: 'Regenerate Q2 with this choice' })).toBeNull();
  });

  it('shows the AI busy countdown on the task that waits', async () => {
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', version: 5, aiMode: 'LIVE', activeJobId: 'j' } as unknown as LessonDTO);
    const waits = [{ step: 'draft Q3', attempt: 2, of: 4, retryAt: new Date(Date.now() + 24_500).toISOString() }];
    vi.mocked(api.getJob).mockResolvedValue({ id: 'j', type: 'GENERATE', status: 'RUNNING', steps: [], waits });
    const slots = overview().slots.map((slot) => (slot.slot === 'Q3' ? { ...slot, progress: 'CHECKING' as const, draftStatus: 'VALIDATING' as const } : slot));
    vi.mocked(api.getTasks).mockResolvedValue({ slots });
    await render(<TasksPage />);
    const row = (await screen.findByText(/Trying again in 0:2\d \(try 2 of 4\)/)).closest('tr')!;
    expect(within(row).getByText('Checking…')).toBeInTheDocument();
  });

  it('a busy wait that has run out says it is trying again now', async () => {
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', version: 5, aiMode: 'LIVE', activeJobId: 'j' } as unknown as LessonDTO);
    const waits = [{ step: 'translate Q1', attempt: 3, of: 4, retryAt: new Date(Date.now() - 5_000).toISOString() }];
    vi.mocked(api.getJob).mockResolvedValue({ id: 'j', type: 'GENERATE', status: 'RUNNING', steps: [], waits });
    vi.mocked(api.getTasks).mockResolvedValue(overview());
    await render(<TasksPage />);
    expect(await screen.findByText(/Trying again now \(try 3 of 4\)/)).toBeInTheDocument();
  });

  it('a choice sends the lesson version', async () => {
    vi.mocked(api.getTasks).mockResolvedValue(overview({ sufficiency: 'UNCERTAIN', draftStatus: null }));
    vi.mocked(api.chooseSufficiency).mockResolvedValue({ id: 'j' } as never);
    await render(<TasksPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Regenerate Q4 with this choice' }));
    await waitFor(() => expect(api.chooseSufficiency).toHaveBeenCalledWith('l1', 'Q4', { choice: 'REFOCUS', baseVersion: 5 }, expect.any(String)));
  });
});

describe('T8 logic review', () => {
  beforeEach(() => {
    vi.mocked(api.getLogicReview).mockResolvedValue({ pairs: [], challenges: [], boundedEditActions: [{ challengeId: 'TN1', label: 'TN1' }, { challengeId: 'TN2', label: 'TN2' }] } as never);
    vi.mocked(api.getPreview).mockResolvedValue({ draftVersion: 3 } as never);
  });

  it('the Logic page tabs move with the arrow keys', async () => {
    await render(<LogicPage />);
    const pairs = await screen.findByRole('tab', { name: /16-pair/ });
    act(() => pairs.focus());
    fireEvent.keyDown(pairs, { key: 'ArrowRight' });
    const prompts = screen.getByRole('tab', { name: /Think again/ });
    await waitFor(() => expect(prompts).toHaveFocus());
    expect(prompts).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', prompts.id);
  });

  it('typing a prompt in Adjust logic counts as unsaved text', async () => {
    await render(<LogicPage />);
    fireEvent.mouseDown(await screen.findByRole('tab', { name: /Adjust/ }));
    expect(hasUnsavedText()).toBe(false);
    fireEvent.change(await screen.findByLabelText('New wording'), { target: { value: 'Look at the table again.' } });
    expect(hasUnsavedText()).toBe(true);
  });

  it('the Logic dropdown picks a prompt with the keyboard', async () => {
    await render(<LogicPage />);
    fireEvent.mouseDown(await screen.findByRole('tab', { name: /Adjust/ }));
    const which = await screen.findByRole('combobox', { name: 'Which prompt' });
    fireEvent.keyDown(which, { key: 'Enter' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Prompt 2' }), { key: 'Enter' });
    expect(which).toHaveTextContent('Prompt 2');
  });
});

describe('T12 translation', () => {
  const translation = (over: object = {}) => ({ status: 'READY', locale: 'vi', version: 2, texts: [{ from: 'Which statement?', to: 'Nhận định nào?' }], keywords: {}, findings: [], ...over });
  const showing = (slot: string, value: object | undefined) => {
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', version: 5, aiMode: 'LIVE' } as unknown as LessonDTO);
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: [approvalTask(slot, value ? { translation: value } as never : {})], contentManifestHash: '', canApprove: true } as never);
  };

  it('shows both languages side by side', async () => {
    showing('Q1', translation());
    await render(<ApprovePage />);
    expect(await screen.findByText('Which statement?')).toBeInTheDocument();
    expect(screen.getByText('Nhận định nào?')).toBeInTheDocument();
  });

  it('a long translation keeps its lines in one scrollable box', async () => {
    showing('Q1', translation());
    await render(<ApprovePage />);
    const box = await screen.findByRole('region', { name: 'Lines in Q1' });
    expect(box).toHaveAttribute('tabindex', '0');
    expect(box).toHaveTextContent('Which statement?');
    expect(screen.getByText('1 line')).toBeInTheDocument();
  });

  it('a failed translation can be retried, and the task cannot be approved', async () => {
    showing('Q1', translation({ status: 'FAILED', texts: [] }));
    vi.mocked(api.retryTranslation).mockResolvedValue({ id: 'j' } as never);
    await render(<ApprovePage />);
    fireEvent.click(await screen.findByRole('checkbox'));
    expect(screen.getByRole('button', { name: 'Approve Q1' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry translation' }));
    await waitFor(() => expect(api.retryTranslation).toHaveBeenCalledWith('l1', 'Q1', expect.any(String)));
  });

  it('Approve keeps the confirm checkbox required', async () => {
    showing('Q1', translation());
    await render(<ApprovePage />);
    const approve = await screen.findByRole('button', { name: 'Approve Q1' });
    const confirm = screen.getByRole('checkbox');
    expect(confirm).toHaveAttribute('data-slot', 'checkbox');
    expect(approve).toBeDisabled();
    fireEvent.click(confirm);
    expect(approve).toBeEnabled();
  });

  it('a blocked translation shows why and stops approval', async () => {
    showing('Q1', translation({ status: 'BLOCKED', findings: [{ status: 'BLOCKER', findingCode: 'NUMBER_CHANGED', text: 'Which statement?', explanationForTeacher: 'A number changed.' }] }));
    await render(<ApprovePage />);
    expect(await screen.findByText('A number changed.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('button', { name: 'Approve Q1' })).toBeDisabled();
  });

  it('a teacher can edit one translated line', async () => {
    showing('Q1', translation());
    vi.mocked(api.editTranslation).mockResolvedValue({ id: 'j' } as never);
    await render(<ApprovePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit translation' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Which statement?' }), { target: { value: 'Câu nào đúng?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and recheck' }));
    await waitFor(() => expect(api.editTranslation).toHaveBeenCalledWith('l1', 'Q1', { from: 'Which statement?', to: 'Câu nào đúng?', translationVersion: 2 }, expect.any(String)));
  });

  it('an edited translated line counts as unsaved text until it matches again', async () => {
    showing('Q1', translation());
    await render(<ApprovePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit translation' }));
    expect(hasUnsavedText()).toBe(false);
    fireEvent.change(screen.getByRole('textbox', { name: 'Which statement?' }), { target: { value: 'Câu nào đúng?' } });
    expect(hasUnsavedText()).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: 'Which statement?' }), { target: { value: 'Nhận định nào?' } });
    expect(hasUnsavedText()).toBe(false);
  });

  it('a blocked or stuck translation can be retried', async () => {
    showing('Q1', translation({ status: 'BLOCKED' }));
    const { unmount } = await render(<ApprovePage />);
    expect(await screen.findByRole('button', { name: 'Retry translation' })).toBeInTheDocument();
    unmount();
    showing('Q1', translation({ status: 'WORKING', stuck: true }));
    await render(<ApprovePage />);
    expect(await screen.findByRole('button', { name: 'Retry translation' })).toBeInTheDocument();
  });

  it('Q5 shows the keywords for review', async () => {
    showing('Q5', translation({ keywords: { training: ['đào tạo', 'kỹ năng'] } }));
    await render(<ApprovePage />);
    expect(await screen.findByText('đào tạo, kỹ năng')).toBeInTheDocument();
  });

  it('approval sends the translation version', async () => {
    showing('Q1', translation());
    vi.mocked(api.approveTask).mockResolvedValue({ taskReleaseId: 'r', releaseLabel: 'r1' });
    await render(<ApprovePage />);
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Approve Q1' }));
    await waitFor(() => expect(api.approveTask).toHaveBeenCalledWith('l1', 'Q1', expect.objectContaining({ translationVersion: 2 }), expect.any(String)));
  });

  it('an upload with no translation yet offers a retry, and the sample lesson shows nothing', async () => {
    showing('Q1', undefined);
    const { unmount } = await render(<ApprovePage />);
    expect(await screen.findByRole('button', { name: 'Retry translation' })).toBeInTheDocument();
    unmount();
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', version: 5, aiMode: 'SEEDED' } as unknown as LessonDTO);
    await render(<ApprovePage />);
    await screen.findByRole('button', { name: 'Approve Q1' });
    expect(screen.queryByRole('button', { name: 'Retry translation' })).toBeNull();
  });
});

describe('T7, T9 and T11', () => {
  it('Go to Approval 2 shows the remaining count', async () => {
    vi.mocked(api.getTasks).mockResolvedValue(overview({ draftStatus: 'BLOCKED' }));
    await render(<PreviewPage />);
    expect(await screen.findByRole('link', { name: /Go to Approval 2\s*1/ })).toBeInTheDocument();
  });

  it('quick edit has an accessible name per option', async () => {
    await render(<PreviewPage />);
    expect(await screen.findByRole('button', { name: 'Quick edit statement A' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quick edit statement B' })).toBeInTheDocument();
  });

  it('checks open as a one-line summary, and only a check that needs review is spelled out', async () => {
    vi.mocked(api.getPreview).mockResolvedValue(preview({ gates: [{ gateId: 'QG1', status: 'REVIEW_REQUIRED', explanationForTeacher: 'May be too easy' }, { gateId: 'QG2', status: 'PASS', explanationForTeacher: 'Fine' }] as never }));
    await render(<PreviewPage />);
    expect(await screen.findByText('1 check needs your review')).toBeInTheDocument();
    expect(screen.getByText('May be too easy')).toBeVisible();
    expect(screen.queryByText('Fine')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all checks' }));
    expect(await screen.findByText('Fine')).toBeVisible();
    expect(screen.getByText('4 statements')).toBeVisible();
  });

  it('a task whose checks all pass says so in one line', async () => {
    await render(<PreviewPage />);
    expect(await screen.findByText('All checks passed')).toBeInTheDocument();
    expect(screen.queryByText('Fine')).toBeNull();
  });

  it('rule IDs in check notes read as prompt names', async () => {
    vi.mocked(api.getPreview).mockResolvedValue(preview({ gates: [{ gateId: 'QG5', status: 'BLOCKER', explanationForTeacher: 'Prompt TN2 states the idea; FB stays neutral.' }] as never }));
    await render(<PreviewPage />);
    expect(await screen.findByText('Prompt 2 states the idea; Neutral prompt stays neutral.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/TN[0-9]/);
    expect(document.body.textContent).not.toContain('FB ');
  });

  it('statements and cards are lettered as students see them, and notes never show A1 or E4', async () => {
    vi.mocked(api.getPreview).mockResolvedValue(preview({
      answers: [{ id: 'A1', text: 'First', teacherLabel: 'Correct', sourceAnchor: 'p. 8' }, { id: 'A2', text: 'Second', teacherLabel: 'Wrong', sourceAnchor: 'p. 8' }, { id: 'A3', text: 'Third', teacherLabel: 'Wrong', sourceAnchor: 'p. 8' }, { id: 'A4', text: 'Fourth', teacherLabel: 'Wrong', sourceAnchor: 'p. 8' }],
      evidence: [{ id: 'E1', text: 'Card', teacherLabel: 'Full', relationNote: 'covers both parts of A1', sourceAnchor: 'p. 8' }],
      gates: [{ gateId: 'QG3', status: 'REVIEW_REQUIRED', explanationForTeacher: 'A4 is easy to rule out. Same as E1.' }],
      exampleChallenges: [{ label: 'TN4', purpose: 'Relevance', whenShown: 'When a student picks a card that does not explain shares (E4)', message: 'Look again.' }],
    } as never));
    await render(<PreviewPage />);
    expect(await screen.findByText('covers both parts of statement A')).toBeInTheDocument();
    expect(screen.getByText('Statement D is easy to rule out. Same as card A.')).toBeInTheDocument();
    expect(screen.getByText('When a student picks a card that does not explain shares (card D)')).toBeInTheDocument();
    expect([...document.querySelectorAll('.items .k')].map((k) => k.textContent)).toEqual(['A', 'B', 'C', 'D', 'A']);
    expect(document.body.textContent).not.toMatch(/[AE][0-9]/);
  });

  it('no middle dots float between labels, and the task name stands on its own', async () => {
    vi.mocked(api.getPreview).mockResolvedValue(preview({ answers: [{ id: 'A1', text: 'First', teacherLabel: 'Correct · source supports both parts', sourceAnchor: 'p. 8' }] as never }));
    await render(<PreviewPage />);
    expect(await screen.findByText('Correct')).toBeInTheDocument();
    expect(screen.getByText('source supports both parts')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/^Q1Statement \+ evidence$/);
    expect(document.querySelector('.task-main')!.textContent).not.toContain('·');
    expect(screen.queryByText(/^Draft v/)).toBeNull();
  });

  it('try a case shows the prompt without any rule detail', async () => {
    vi.mocked(api.tryCase).mockResolvedValue({ answerId: 'A1', evidenceId: 'E1', wouldReceive: { label: 'TN2', purpose: 'Enough', message: 'Is it enough?' } });
    await render(<PreviewPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Statement A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Card A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show the prompt' }));
    expect(await screen.findByText('Is it enough?')).toBeInTheDocument();
    expect(screen.getByText('Shows only the prompt the student gets, not the selection rules.')).toBeInTheDocument();
  });

  it('while rechecking the banner shows and edits are locked', async () => {
    vi.mocked(api.getPreview).mockResolvedValue(preview({ status: 'VALIDATING' }));
    await render(<PreviewPage />);
    expect(await screen.findByText('The preview is outdated because you just edited it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quick edit statement A' })).toBeDisabled();
  });

  it('a recheck resumes from activeJobId', async () => {
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', activeJobId: 'j1', currentTaskDraftIds: {} } as unknown as LessonDTO);
    vi.mocked(api.getJob).mockResolvedValue({ id: 'j1', type: 'RERUN', status: 'RUNNING', steps: [] } as never);
    await render(<PreviewPage />);
    await waitFor(() => expect(api.getJob).toHaveBeenCalledWith('j1'));
  });

  it('a new fact in a quick edit shows the three actions', async () => {
    vi.mocked(api.sendEdit).mockRejectedValue(new api.ApiError(409, 'NEEDS_SOURCE_ROUTE'));
    await render(<PreviewPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Quick edit statement A' }));
    fireEvent.change(screen.getByLabelText('Quick edit statement A', { selector: 'textarea' }), { target: { value: 'Fell by 5%' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and recheck' }));
    expect(await screen.findByText("Couldn't save Quick edit")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edit source (Approval 1 again)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revert to the previous wording' })).toBeInTheDocument();
  });

  it('a teacher save that fails because LOGINA was updated keeps the typed text and offers Copy', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    vi.mocked(api.sendEdit).mockRejectedValue(new api.ApiError(400, 'APP_UPDATED'));
    await render(<PreviewPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Quick edit statement A' }));
    fireEvent.change(screen.getByLabelText('Quick edit statement A', { selector: 'textarea' }), { target: { value: 'My careful wording' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and recheck' }));
    expect(await screen.findByText('LOGINA was updated while you were working. Reload to continue. Your saved work is kept.')).toBeInTheDocument();
    expect(screen.getByLabelText('Quick edit statement A', { selector: 'textarea' })).toHaveValue('My careful wording');
    fireEvent.click(screen.getByRole('button', { name: 'Copy your text' }));
    expect(writeText).toHaveBeenCalledWith('My careful wording');
    vi.unstubAllGlobals();
  });

  it('a conflict says someone else saved first and offers to copy', async () => {
    vi.mocked(api.sendEdit).mockRejectedValue(new api.ApiError(409, 'VERSION_CONFLICT'));
    await render(<PreviewPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Quick edit statement A' }));
    fireEvent.change(screen.getByLabelText('Quick edit statement A', { selector: 'textarea' }), { target: { value: 'New' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and recheck' }));
    expect(await screen.findByText('Someone else saved first')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy your wording' })).toBeInTheDocument();
  });

  it('FAILED shows Try again and never the old pass, and Try again posts a rerun', async () => {
    vi.mocked(api.getPreview).mockResolvedValue(preview({ status: 'FAILED' }));
    vi.mocked(api.rerunTask).mockResolvedValue({ id: 'j' } as never);
    await render(<PreviewPage />);
    expect((await screen.findAllByText('Check failed')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(api.rerunTask).toHaveBeenCalledWith('l1', 'Q1', expect.any(String)));
  });

  it('a Q2 to Q5 summary has example prompts and no edit controls', async () => {
    params.slot = 'Q2';
    vi.mocked(api.getPreview).mockResolvedValue({ slot: 'Q2', draftId: 'd', draftVersion: 2, taskType: 'EVIDENCE_RANKING', status: 'MACHINE_PASS', questionStem: 'Rank', gates: [], exampleChallenges: preview().exampleChallenges, blockers: 0, canApprove: true, taskBody: { cards: [{ cardId: 'K1', text: 'Card one' }], basis: 'b', teacherLabels: { K1: 'Strongest' } } } as never);
    await render(<PreviewPage />);
    expect(await screen.findByText('Card one')).toBeInTheDocument();
    expect(screen.getByText('Strongest')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Quick edit/ })).toBeNull();
  });

  const summary = (slot: string, taskBody: object) =>
    ({ slot, draftId: 'd', draftVersion: 2, taskType: 'EVIDENCE_RANKING', status: 'MACHINE_PASS', questionStem: 'Stem', gates: [], exampleChallenges: preview().exampleChallenges, blockers: 0, canApprove: true, taskBody: { teacherLabels: {}, ...taskBody } }) as never;

  /** Opens the folded "Students will also see" section and returns it. */
  const studentsSee = async () => {
    const toggle = await screen.findByRole('button', { name: 'Students will also see' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('heading', { name: 'Students will also see' })).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    return within(document.getElementById(toggle.getAttribute('aria-controls')!)!);
  };

  it('Q1 folds the lesson table under Students will also see', async () => {
    const table = { caption: 'Employed workers by sector (%)', columns: ['2010', '2021'], rows: [{ label: 'Agriculture', values: [49.5, 29.1] }, { label: 'Services', values: [29.5, 37.8] }], sourceRef: 'Table 8.1' };
    vi.mocked(api.getPreview).mockResolvedValue(preview({ taskBody: { material: { table } } }));
    await render(<PreviewPage />);
    const panel = await studentsSee();
    expect(panel.getByText('Employed workers by sector (%)')).toBeVisible();
    expect(panel.getByRole('button', { name: /^Agriculture/ })).toHaveTextContent('49.5%');
  });

  it('Q2 lists each lesson line with its key phrase', async () => {
    params.slot = 'Q2';
    vi.mocked(api.getPreview).mockResolvedValue(summary('Q2', { basis: 'b', cards: [{ cardId: 'K1', text: 'Card one', sourceLine: 'Cities draw workers.', keyPhrase: 'draw workers', ask: 'Why?' }, { cardId: 'K2', text: 'Card two', sourceLine: 'Factories hire.' }] }));
    await render(<PreviewPage />);
    const panel = await studentsSee();
    expect(panel.getByText('draw workers')).toBeVisible();
    expect(panel.getByText('draw workers').tagName).toBe('MARK');
    expect(panel.getByText(/Factories hire\./)).toBeVisible();
    expect(panel.getByText('Why?')).toBeVisible();
  });

  it('Q3 lists the gains and costs of each option', async () => {
    params.slot = 'Q3';
    vi.mocked(api.getPreview).mockResolvedValue(summary('Q3', { options: [{ optionId: 'O1', text: 'Move', gains: ['Pays more', 'New skills'] }, { optionId: 'O2', text: 'Stay' }], tradeOffs: [{ tradeOffId: 'D1', optionId: 'O1', text: 'Far from family', reasons: [] }] }));
    await render(<PreviewPage />);
    const panel = await studentsSee();
    for (const text of ['Pays more', 'New skills', 'Far from family']) expect(panel.getByText(text)).toBeVisible();
    expect(panel.queryAllByRole('button')).toHaveLength(0);
  });

  it('Q4 lists each check with its in or not in label', async () => {
    params.slot = 'Q4';
    vi.mocked(api.getPreview).mockResolvedValue(summary('Q4', { frame: 'A [s1]', slots: [], cards: [], checks: [{ checkId: 'H1', text: 'Share of farm workers', inLesson: true, note: 'Table 8.1.' }, { checkId: 'H2', text: 'Farm output', inLesson: false, note: 'No figures.' }, { checkId: 'H3', text: 'Total workers', inLesson: false, note: 'Shares only.' }] }));
    await render(<PreviewPage />);
    const panel = await studentsSee();
    const items = panel.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent(/Share of farm workers.*In the lesson.*Table 8\.1\./);
    expect(items[1]).toHaveTextContent(/Farm output.*Not in the lesson.*No figures\./);
  });

  it('Q5 lists every fact', async () => {
    params.slot = 'Q5';
    vi.mocked(api.getPreview).mockResolvedValue(summary('Q5', { instructions: 'Finish', maxCharsPerField: 120, starters: [], facts: [{ factId: 'F1', text: 'First fact.' }, { factId: 'F2', text: 'Second fact.' }, { factId: 'F3', text: 'Third fact.' }] }));
    await render(<PreviewPage />);
    const panel = await studentsSee();
    for (const text of ['First fact.', 'Second fact.', 'Third fact.']) expect(panel.getByText(text)).toBeVisible();
  });

  it('a task without lesson material shows nothing extra', async () => {
    const { unmount } = await render(<PreviewPage />);
    await screen.findByText('First');
    expect(screen.queryByText('Students will also see')).toBeNull();
    unmount();
    params.slot = 'Q3';
    vi.mocked(api.getPreview).mockResolvedValue(summary('Q3', { options: [{ optionId: 'O1', text: 'Move' }], tradeOffs: [{ tradeOffId: 'D1', optionId: 'O1', text: 'Far from family', reasons: [] }] }));
    await render(<PreviewPage />);
    await screen.findByText('Move');
    expect(screen.queryByText('Students will also see')).toBeNull();
  });

  it('a blocked task opens its prompts with an inline editor, and fallback cannot be edited', async () => {
    params.slot = 'Q4';
    vi.mocked(api.getPreview).mockResolvedValue({ slot: 'Q4', draftId: 'd4', draftVersion: 3, taskType: 'COUNTERARGUMENT', status: 'BLOCKED', questionStem: 'Rebut', gates: [], exampleChallenges: preview().exampleChallenges, blockers: 1, canApprove: false, taskBody: { frame: 'A [s1]', slots: [], cards: [], teacherLabels: {} } } as never);
    vi.mocked(api.getChallenges).mockResolvedValue({ slot: 'Q4', draftVersion: 3, candidateSetVersion: 1, challenges: [
      { challengeId: 'TN2', label: 'TN2', purpose: 'Enough', whenShown: 'x', message: 'Productivity rose.', isFallback: false, sourceAnchor: 'p. 8' },
      { challengeId: 'FB', label: 'Fallback', purpose: 'Neutral', whenShown: 'y', message: 'Check once more.', isFallback: true, sourceAnchor: 'p. 8' },
    ] });
    vi.mocked(api.sendEdit).mockResolvedValue({ editId: 'e', newDraftIds: [], staleDraftIds: [], jobId: 'j' });
    await render(<PreviewPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Prompt 2' }));
    expect(screen.queryByRole('button', { name: 'Edit Neutral prompt' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Edit Prompt 2', { selector: 'textarea' }), { target: { value: 'What else would you need to know?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and recheck' }));
    await waitFor(() => expect(api.sendEdit).toHaveBeenCalledWith('l1', { editScope: 'LOGIC', targetType: 'challenge', targetId: 'd4', changedRefs: ['TN2'], baseVersion: 3, payload: { challengeId: 'TN2', message: 'What else would you need to know?' } }, expect.any(String)));
  });

  it('every prompt is listed once, without a View all button, and the neutral prompt comes last', async () => {
    vi.mocked(api.getChallenges).mockResolvedValue({ slot: 'Q1', draftVersion: 3, candidateSetVersion: 1, challenges: [
      { challengeId: 'FB', label: 'FB', purpose: 'Fallback', whenShown: 'Otherwise', message: 'Check once more.', isFallback: true, sourceAnchor: 'p. 8' },
      { challengeId: 'TN1', label: 'TN1', purpose: 'Direction', whenShown: 'When wrong', message: 'Look again.', isFallback: false, sourceAnchor: 'p. 8' },
    ] });
    await render(<PreviewPage />);
    expect(await screen.findByText('Check once more.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View all prompts' })).toBeNull();
    expect(screen.getAllByText('Look again.')).toHaveLength(1);
    expect([...document.querySelectorAll('.prompt-list > li [data-slot="badge"]')].map((b) => b.textContent)).toEqual(['Prompt 1', 'Neutral prompt']);
  });
});

describe('T8 pair grid', () => {
  it('renders 16 cells with relation, reason and target', async () => {
    const pairs = ['A1', 'A2', 'A3', 'A4'].flatMap((answerId) => ['E1', 'E2', 'E3', 'E4'].map((evidenceId) => ({ answerId, evidenceId, relationLabel: 'Partial', explanation: `${answerId} with ${evidenceId}`, goesTo: 'TN1' })));
    await render(<PairGrid pairs={pairs} />);
    expect(screen.getAllByText('Prompt 1')).toHaveLength(16);
    expect(screen.queryByText('TN1')).toBeNull();
    expect(screen.getByText('Statement C with card B')).toBeInTheDocument();
    expect([...document.querySelectorAll('.pairs .hd')].map((cell) => cell.textContent)).toEqual(['Statement x Card', 'A', 'B', 'C', 'D', 'A', 'B', 'C', 'D']);
  });
});

describe('T10', () => {
  it('shows before and after, impact and unchanged releases', async () => {
    vi.mocked(api.getSourceDraft).mockResolvedValue({ sourceModelDraftId: 'd', version: 2, editedClaims: [{ claimId: 'c', before: 'Old claim', after: 'New claim', evidence: 'Table' }], impact: [{ slot: 'Q1', usesClaim: true, refs: ['A1'] }, { slot: 'Q2', usesClaim: false, refs: [] }], unaffectedSlots: ['Q2'], assignedReleasesUnchanged: [{ classLabel: '12A3', releaseLabel: 'r4' }], approveReady: true });
    await render(<SourceEditPage />);
    expect(await screen.findByText('Old claim')).toBeInTheDocument();
    expect(screen.getByText('New claim')).toBeInTheDocument();
    expect(screen.getByText('Yes, statement A')).toBeInTheDocument();
    expect(screen.getByText(/12A3 r4/)).toBeInTheDocument();
  });
});

describe('T12 and T13', () => {
  const finding = { gateId: 'QG1', findingCode: 'TREND', explanationForTeacher: 'May be too easy', overridable: true } as const;

  it('a draft still missing shows the way back, not an error', async () => {
    vi.mocked(api.getApproval).mockRejectedValue(new api.ApiError(409, 'TASKS_NOT_READY'));
    await render(<ApprovePage />);
    expect(await screen.findByText(/Every task needs a draft/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the tasks' })).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong. Please try again.')).toBeNull();
  });

  it('a check has a plain name, not a code', async () => {
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: [approvalTask('Q1', { decisionsNeeded: [finding] })], contentManifestHash: 'h', canApprove: true });
    await render(<ApprovePage />);
    expect(await screen.findByText('Teaching goal')).toBeInTheDocument();
    expect(screen.queryByText('QG1')).toBeNull();
  });

  it('the reason box opens only when the teacher chooses to accept', async () => {
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: [approvalTask('Q1', { decisionsNeeded: [finding] })], contentManifestHash: 'h', canApprove: true });
    await render(<ApprovePage />);
    expect(await screen.findByText('May be too easy')).toBeInTheDocument();
    expect(screen.queryByLabelText('Accept warning, give a reason')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Accept with a reason' }));
    expect(screen.getByLabelText('Accept warning, give a reason')).toBeInTheDocument();
  });

  it('the same warning on one check appears once, and the decision covers both', async () => {
    const twin = { ...finding, findingCode: 'CLUE' };
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: [approvalTask('Q1', { decisionsNeeded: [finding, twin] })], contentManifestHash: 'h', canApprove: true });
    await render(<ApprovePage />);
    expect(await screen.findAllByText('May be too easy')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Accept with a reason' }));
    fireEvent.change(screen.getByLabelText('Accept warning, give a reason'), { target: { value: 'Fits' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save decision' }));
    await waitFor(() => expect(api.sendDisposition).toHaveBeenCalledTimes(2));
    expect(api.sendDisposition).toHaveBeenCalledWith('l1', 'Q1', expect.objectContaining({ findingCode: 'TREND' }), expect.any(String));
    expect(api.sendDisposition).toHaveBeenCalledWith('l1', 'Q1', expect.objectContaining({ findingCode: 'CLUE' }), expect.any(String));
  });

  it('a warning needs a reason, and approve waits for it', async () => {
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: [approvalTask('Q1', { decisionsNeeded: [finding] }), approvalTask('Q2'), approvalTask('Q3'), approvalTask('Q4'), approvalTask('Q5')], contentManifestHash: 'h', canApprove: false });
    await render(<ApprovePage />);
    expect(await screen.findByRole('button', { name: 'Approve Q1' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Accept with a reason' }));
    const save = screen.getByRole('button', { name: 'Save decision' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Accept warning, give a reason'), { target: { value: 'Fits' } });
    fireEvent.click(save);
    await waitFor(() => expect(api.sendDisposition).toHaveBeenCalledWith('l1', 'Q1', { decision: 'TEACHER_ACCEPT_WITH_REASON', gateId: 'QG1', findingCode: 'TREND', reason: 'Fits', baseVersion: 3 }, expect.any(String)));
  });

  it('a blocker cannot be accepted, only opened to fix', async () => {
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: [approvalTask('Q1', { status: 'BLOCKED', gatesSummary: { aggregate: 'BLOCKED', gates: [{ gateId: 'QG5', status: 'BLOCKER', explanationForTeacher: 'Gives away the answer' }] } }), approvalTask('Q2'), approvalTask('Q3'), approvalTask('Q4'), approvalTask('Q5')], contentManifestHash: 'h', canApprove: false });
    await render(<ApprovePage />);
    expect(await screen.findByRole('link', { name: 'Open to fix' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save decision' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Approve Q1' })).toBeDisabled();
  });

  it('approving needs the confirmation tick and sends the seen version', async () => {
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'].map((slot) => approvalTask(slot)), contentManifestHash: 'h', canApprove: true });
    vi.mocked(api.approveTask).mockResolvedValue({ taskReleaseId: 'r', releaseLabel: 'r3' });
    await render(<ApprovePage />);
    const approve = await screen.findByRole('button', { name: 'Approve Q1' });
    expect(approve).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(approve);
    await waitFor(() => expect(api.approveTask).toHaveBeenCalledWith('l1', 'Q1', { expectedDraftVersion: 3, previewHash: 'h', candidateSetVersion: 1, confirmed: true }, expect.any(String)));
  });

  it('a disabled Approve says what it is waiting for', async () => {
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'].map((slot) => approvalTask(slot)), contentManifestHash: 'h', canApprove: true });
    await render(<ApprovePage />);
    expect(await screen.findByText('Tick the box to confirm.')).toBeInTheDocument();
    expect(screen.getByText('Approve every task to assign.')).toBeInTheDocument();
  });

  it('Assign stays disabled until all five are approved', async () => {
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: [approvalTask('Q1', { approvedAt: '2026-10-31T00:00:00.000Z', releaseLabel: 'r4' }), approvalTask('Q2'), approvalTask('Q3'), approvalTask('Q4'), approvalTask('Q5')], contentManifestHash: 'h', canApprove: true });
    await render(<ApprovePage />);
    expect(await screen.findByRole('button', { name: 'Assign (1/5)' })).toBeDisabled();
    expect(screen.getByText('r4')).toBeInTheDocument();
  });

  it('T13 assigns with no student count and goes to tracking', async () => {
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'].map((slot) => approvalTask(slot, { releaseLabel: 'r2' })), contentManifestHash: 'h', canApprove: true });
    vi.mocked(api.assignLesson).mockResolvedValue({ assignmentId: 'asg1', revision: 1, releaseLabels: {} } as never);
    await render(<AssignPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Assign' })).toBeEnabled());
    expect(screen.queryByText('12A3')).toBeNull();
    expect(screen.queryByText(/\d+ students/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/t/assignments/$id', params: { id: 'asg1' } }));
    expect(vi.mocked(api.assignLesson).mock.calls[0]?.[1]).toEqual({ classId: 'c', baseVersion: 5 });
  });

  it('a double click on Assign sends one request', async () => {
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'].map((slot) => approvalTask(slot, { releaseLabel: 'r2' })), contentManifestHash: 'h', canApprove: true });
    vi.mocked(api.assignLesson).mockClear();
    vi.mocked(api.assignLesson).mockReturnValue(new Promise(() => {}));
    await render(<AssignPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Assign' })).toBeEnabled());
    const button = screen.getByRole('button', { name: 'Assign' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    expect(api.assignLesson).toHaveBeenCalledTimes(1);
  });
});

describe('T14 and T15', () => {
  const tracking = {
    assignmentId: 'a',
    revision: 1,
    releaseLabels: { Q1: 'r4', Q2: 'r2', Q3: 'r2', Q4: 'r4', Q5: 'r3' },
    counts: { started: 8, complete: 8 },
    outcomeTotals: { RIGHT_RIGHT: 1, WRONG_RIGHT: 1, RIGHT_WRONG: 0, WRONG_WRONG: 0 },
    rightAtEndBySlot: { Q1: 2, Q2: 0, Q3: 0, Q4: 0, Q5: 0 },
    mistakes: [],
    participants: [
      { attemptId: 'att1', displayNumber: 1, outcomes: { Q1: 'RIGHT_RIGHT' }, confidences: { Q1: 8 }, endedWrongCount: 0, needsFollowUp: false, participantCode: 'P-7K2M', isSimulated: false, status: 'COMPLETE', submittedCount: 5, keepCount: 4, reviseCount: 1, confidenceBefore: 7, confidenceAfter: 8 },
      { attemptId: 'att2', displayNumber: 2, outcomes: { Q1: 'WRONG_RIGHT' }, confidences: { Q1: 6 }, endedWrongCount: 0, needsFollowUp: false, isSimulated: false, status: 'COMPLETE', submittedCount: 5, keepCount: 5, reviseCount: 0 },
    ],
    perTask: [{ slot: 'Q1', submitted: 8, keep: 4, revise: 4, avgConfidenceBefore: 6.8, avgConfidenceAfter: 7.6, deliveredChallenges: [{ label: 'TN1', message: 'Compare the figures.', count: 3, revised: 1 }, { label: 'TN2', message: 'Check the card.', count: 2, revised: 2 }] }],
    q1Relations: { releaseLabel: 'r4', denominator: 8, before: { full: 2, partial: 2, contradicts: 3, irrelevant: 1 }, after: { full: 5, partial: 1, contradicts: 2, irrelevant: 0 } },
  } as unknown as ClassTrackingDTO;

  it('shows N started and M finished, and a square links to the trace', async () => {
    vi.mocked(api.getTracking).mockResolvedValue(tracking);
    await render(<TrackingPage />);
    expect(await screen.findByText('8 students started, 8 finished.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Student 1, Q1, Was right and stayed right' })).toHaveAttribute('href', '/t/attempts/$id/trace/$slot');
  });

  it('class results has a back button to the lesson sets', async () => {
    vi.mocked(api.getTracking).mockResolvedValue(tracking);
    await render(<TrackingPage />);
    expect(await screen.findByRole('link', { name: 'Back to lesson sets' })).toHaveAttribute('href', '/t/lessons');
  });

  it('keeps the disclaimer, and the prompts tab lists every prompt with what followed', async () => {
    vi.mocked(api.getTracking).mockResolvedValue(tracking);
    const { container } = await render(<TrackingPage />);
    expect(await screen.findByText(/not enough to conclude that students learned better/)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Think-again prompts/ }));
    expect(screen.getByRole('tab', { name: /Think-again prompts/ })).toHaveAttribute('aria-selected', 'true');
    const prompts = [...container.querySelectorAll('.prompt-row')].map((row) => row.textContent);
    expect(prompts).toEqual(['Prompt 1Compare the figures.1 of 3 revised', 'Prompt 2Check the card.2 of 2 revised']);
    expect(container.querySelector('.prompt-row [tremor-id="tremor-raw"]')).not.toBeNull();
  });

  it('the arrow keys move between the tabs', async () => {
    vi.mocked(api.getTracking).mockResolvedValue(tracking);
    await render(<TrackingPage />);
    const overview = await screen.findByRole('tab', { name: 'Overview' });
    act(() => overview.focus());
    fireEvent.keyDown(overview, { key: 'ArrowRight' });
    const mistakes = screen.getByRole('tab', { name: /Common mistakes/ });
    await waitFor(() => expect(mistakes).toHaveFocus());
    expect(mistakes).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', mistakes.id);
  });

  it('an empty class shows the empty note and no NaN', async () => {
    const empty = { ...tracking, counts: { started: 0, complete: 0 }, outcomeTotals: { RIGHT_RIGHT: 0, WRONG_RIGHT: 0, RIGHT_WRONG: 0, WRONG_WRONG: 0 }, participants: [], perTask: [{ slot: 'Q1', submitted: 0, keep: 0, revise: 0, avgConfidenceBefore: null, avgConfidenceAfter: null, deliveredChallenges: [] }] } as unknown as ClassTrackingDTO;
    vi.mocked(api.getTracking).mockResolvedValue(empty);
    const { container } = await render(<TrackingPage />);
    expect(await screen.findByText('No student has started yet.')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/NaN/);
  });

  it('students are numbered, never shown by participant code', async () => {
    vi.mocked(api.getTracking).mockResolvedValue(tracking);
    await render(<TrackingPage />);
    expect(await screen.findByRole('link', { name: 'Student 1' })).toBeInTheDocument();
    expect(screen.queryByText('P-7K2M')).toBeNull();
  });

  it('the words Keep and Revise are gone from the overview', async () => {
    vi.mocked(api.getTracking).mockResolvedValue(tracking);
    const { container } = await render(<TrackingPage />);
    await screen.findByRole('table', { name: 'Every student, every task' });
    expect(container.textContent).not.toMatch(/\bKeep\b|\bRevise\b|kept|revised/);
  });
});

describe('sample pre-fill', () => {
  const sampleLesson = () => vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', title: 'Lesson 8', version: 5, primaryClassId: 'c', currentTaskDraftIds: {}, aiMode: 'SEEDED', contentLocale: 'en' } as unknown as LessonDTO);

  it('quick edit on sample A4 starts with the scripted rewording, ready to save', async () => {
    sampleLesson();
    vi.mocked(api.getPreview).mockResolvedValue(preview({ answers: [{ id: 'A4', text: 'Old wording', teacherLabel: 'Wrong', sourceAnchor: 'p. 8' }] as never }));
    await render(<PreviewPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Quick edit statement D' }));
    expect(screen.getByRole('textbox')).toHaveValue('The share of workers in services decreased, giving way to industry and construction.');
    expect(screen.getByRole('button', { name: 'Save and recheck' })).toBeEnabled();
  });

  it('an uploaded lesson opens quick edit on its own wording', async () => {
    vi.mocked(api.getPreview).mockResolvedValue(preview({ answers: [{ id: 'A4', text: 'Old wording', teacherLabel: 'Wrong', sourceAnchor: 'p. 8' }] as never }));
    await render(<PreviewPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Quick edit statement D' }));
    expect(screen.getByRole('textbox')).toHaveValue('Old wording');
  });

  it('the blocked sample prompt TN2 starts with the scripted fix', async () => {
    sampleLesson();
    params.slot = 'Q4';
    vi.mocked(api.getPreview).mockResolvedValue({ slot: 'Q4', draftId: 'd4', draftVersion: 3, taskType: 'COUNTERARGUMENT', status: 'BLOCKED', questionStem: 'Rebut', gates: [], exampleChallenges: preview().exampleChallenges, blockers: 1, canApprove: false, taskBody: { frame: 'A [s1]', slots: [], cards: [], teacherLabels: {} } } as never);
    vi.mocked(api.getChallenges).mockResolvedValue({ slot: 'Q4', draftVersion: 3, candidateSetVersion: 1, challenges: [{ challengeId: 'TN2', label: 'TN2', purpose: 'Enough', whenShown: 'x', message: 'Productivity rose.', isFallback: false, sourceAnchor: 'p. 8' }] });
    await render(<PreviewPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Prompt 2' }));
    expect(screen.getByLabelText('Edit Prompt 2', { selector: 'textarea' })).toHaveValue('What else would you need to know before saying that agriculture is weaker?');
  });

  it('accepting a warning on the sample starts with the scripted reason', async () => {
    sampleLesson();
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: [approvalTask('Q1', { decisionsNeeded: [{ gateId: 'QG1', findingCode: 'TREND', explanationForTeacher: 'May be too easy', overridable: true }] })], contentManifestHash: 'h', canApprove: true });
    await render(<ApprovePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Accept with a reason' }));
    expect(screen.getByLabelText('Accept warning, give a reason')).toHaveValue('Fits this class');
  });

  it('assigning the sample starts with a message to students and sends it', async () => {
    sampleLesson();
    vi.mocked(api.getApproval).mockResolvedValue({ tasks: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'].map((slot) => approvalTask(slot, { releaseLabel: 'r2' })), contentManifestHash: 'h', canApprove: true });
    vi.mocked(api.assignLesson).mockResolvedValue({ assignmentId: 'asg1', revision: 1, releaseLabels: {} } as never);
    await render(<AssignPage />);
    await waitFor(() => expect(screen.getByLabelText('Message to students (optional)')).toHaveValue('Work through the five tasks on your own. After each answer you can think again once.'));
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(api.assignLesson).toHaveBeenCalledWith('l1', expect.objectContaining({ messageToStudents: 'Work through the five tasks on your own. After each answer you can think again once.' }), expect.any(String)));
  });
});
