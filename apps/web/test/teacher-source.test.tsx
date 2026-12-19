import type { JobDTO, LessonDTO, SourceReviewDTO } from '@logina/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyzePage } from '@/features/lessons/AnalyzePage';
import { clearKeptLesson, CreateLesson } from '@/features/lessons/CreateLesson';
import { CheckPage } from '@/features/source/CheckPage';
import * as api from '@/lib/api';
import { hasUnsavedText } from '@/lib/unsaved';
import { renderWithI18n } from './utils';

const navigate = vi.fn();
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  useNavigate: () => navigate,
  useParams: () => ({ id: 'l1' }),
  Navigate: ({ to }: { to: string }) => <p>{`redirect ${to}`}</p>,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<object>()),
  getMe: vi.fn(),
  getClass: vi.fn(),
  createLesson: vi.fn(),
  registerMaterial: vi.fn(),
  getUploadUrl: vi.fn(),
  startAnalyze: vi.fn(),
  getLesson: vi.fn(),
  getJob: vi.fn(),
  cancelJob: vi.fn(),
  getSourceReview: vi.fn(),
  resolveIssue: vi.fn(async () => ({ ok: true })),
  approveSource: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ ensureSession: vi.fn(async () => {}), idToken: vi.fn(async () => 't'), renewSession: vi.fn(async () => {}) }));

let client: QueryClient;
const queryClientFor = () => client;
const render = (ui: React.ReactElement, lang: 'en' | 'vi' = 'en') => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithI18n(<QueryClientProvider client={client}>{ui}</QueryClientProvider>, { lang });
};

const issue = (id: string, over: Partial<SourceReviewDTO['issues'][number]> = {}) =>
  ({ id, pointNumber: Number(id.slice(3)), issueType: 'MISSING', severity: 'BLOCKER', bubble: `Bubble ${id}`, currentInterpretation: 'Shares only', suggestions: [{ id: 'sug1', text: 'A suggestion', sourceRef: 'p. 8' }], state: 'UNRESOLVED', spans: [{ paragraphId: 'p1', start: 0, end: 5 }], ...over }) as SourceReviewDTO['issues'][number];

const review = (over: Partial<SourceReviewDTO> = {}) =>
  ({
    sourceModelDraftId: 'd',
    version: 4,
    approvedSourceVersion: null,
    readByAI: false,
    summaryClaims: [{ id: 'c1', wording: 'The share fell.', evidenceSnippet: 'it fell', locator: 'p. 8', status: 'VERIFIED' }],
    teacherDecisions: [],
    openGaps: [],
    excluded: [],
    material: { materialVersionId: 'm', fileName: 'a.pdf', mimeType: 'application/pdf', unitKind: 'PAGE', title: 'A', locator: '', paragraphs: [{ id: 'p1', page: 8, text: 'Paragraph text', readBy: 'SEEDED' }] },
    issues: [issue('iss1')],
    approveReady: false,
    blockersRemaining: 1,
    ...over,
  }) as SourceReviewDTO;

const readButton = () => screen.getByRole('button', { name: 'Read my material' });
const ready = () => waitFor(() => expect(readButton()).toBeEnabled());
const useSample = () => fireEvent.click(screen.getByRole('button', { name: 'Use the sample lesson' }));
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const pdf = (name = 'lesson.pdf', mime = 'application/pdf') => new File(['x'], name, { type: mime });

beforeEach(() => {
  vi.clearAllMocks();
  clearKeptLesson();
  vi.mocked(api.getMe).mockResolvedValue({ classIds: ['c1'] } as never);
  vi.mocked(api.getClass).mockResolvedValue({ id: 'c1', name: '12A3' });
  vi.mocked(api.createLesson).mockResolvedValue({ id: 'l1' } as LessonDTO);
  vi.mocked(api.registerMaterial).mockResolvedValue({ materialVersionId: 'm', aiMode: 'SEEDED' });
  vi.mocked(api.startAnalyze).mockResolvedValue({ id: 'j' } as JobDTO);
  vi.mocked(api.getSourceReview).mockResolvedValue(review());
  vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', aiMode: 'LIVE', contentLocale: 'en' } as LessonDTO);
});

describe('Add material', () => {
  it('only the title is required, and its error sits under the field', async () => {
    await render(<CreateLesson sampleAllowed />);
    await ready();
    fireEvent.click(readButton());
    expect(await screen.findByText('Give the lesson a title.')).toBeInTheDocument();
    expect(screen.getByText('Choose a file or use the sample lesson.')).toBeInTheDocument();
    expect(api.createLesson).not.toHaveBeenCalled();
  });

  it('a file and a title are enough, and the title names the material too', async () => {
    vi.mocked(api.getUploadUrl).mockResolvedValue({ uploadId: 'u', url: 'https://upload.test' } as never);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })));
    await render(<CreateLesson />);
    await ready();
    fireEvent.drop(screen.getByTestId('drop'), { dataTransfer: { files: [pdf()] } });
    expect(await screen.findByText('lesson.pdf')).toBeInTheDocument();
    type(/Lesson title/, 'Volcanoes');
    fireEvent.click(readButton());
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/t/lessons/$id/analyze', params: { id: 'l1' } }));
    expect(api.createLesson).toHaveBeenCalledWith(expect.objectContaining({ title: 'Volcanoes', subject: '', topic: '', objective: '' }), expect.any(String));
    expect(api.registerMaterial).toHaveBeenCalledWith('l1', { uploadId: 'u', title: 'Volcanoes' }, expect.any(String));
    vi.unstubAllGlobals();
  });

  it('a dropped file LOGINA cannot read is refused at once', async () => {
    await render(<CreateLesson />);
    await ready();
    fireEvent.drop(screen.getByTestId('drop'), { dataTransfer: { files: [pdf('photo.png', 'image/png')] } });
    expect(await screen.findByText('LOGINA reads PDF or Word files.')).toBeInTheDocument();
    expect(screen.queryByText('photo.png')).toBeNull();
  });

  it('goal, subject, topic and language start folded', async () => {
    await render(<CreateLesson />);
    const fold = screen.getByRole('button', { name: /More options/ });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText(/Subject/)).toBeInTheDocument();
  });

  it('the language defaults to the interface language', async () => {
    await render(<CreateLesson sampleAllowed />, 'vi');
    fireEvent.click(screen.getByRole('button', { name: /Tùy chọn thêm/ }));
    expect(screen.getByRole('combobox', { name: /Ngôn ngữ của học liệu/ })).toHaveTextContent('tiếng Việt');
  });

  it('the sample fills every field in the chosen language, which is sent as contentLocale', async () => {
    await render(<CreateLesson sampleAllowed />);
    await ready();
    useSample();
    expect(screen.getByLabelText(/Lesson title/)).toHaveValue('Lesson 8: Labor and employment');
    fireEvent.click(screen.getByRole('button', { name: /More options/ }));
    expect(screen.getByLabelText(/Subject/)).toHaveValue('Geography');
    expect(screen.getByLabelText(/Topic/)).toHaveValue('Labor and employment');
    expect(screen.getByLabelText(/What should students practise/)).toHaveValue('Students judge whether a statement about the shift in employment structure is fully supported by evidence.');
    const language = screen.getByRole('combobox', { name: /Language of the material/ });
    expect(language).toHaveAttribute('data-slot', 'select-trigger');
    fireEvent.keyDown(language, { key: 'Enter' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Vietnamese' }), { key: 'Enter' });
    expect(screen.getByLabelText(/Lesson title/)).toHaveValue('Bài 8: Lao động và việc làm');
    fireEvent.click(readButton());
    await waitFor(() => expect(api.createLesson).toHaveBeenCalledWith(expect.objectContaining({ title: 'Bài 8: Lao động và việc làm', contentLocale: 'vi' }), expect.any(String)));
  });

  it('choosing a file after the sample clears the words that belong to the sample', async () => {
    await render(<CreateLesson sampleAllowed />);
    await ready();
    useSample();
    type(/Topic/, 'My own topic');
    fireEvent.drop(screen.getByTestId('drop'), { dataTransfer: { files: [pdf()] } });
    expect(screen.getByLabelText(/Lesson title/)).toHaveValue('');
    expect(screen.getByLabelText(/Topic/)).toHaveValue('My own topic');
  });

  it('the sample appears only in demo mode', async () => {
    await render(<CreateLesson sampleAllowed={false} />);
    expect(screen.queryByRole('button', { name: 'Use the sample lesson' })).toBeNull();
  });

  it('the sample skips the upload and goes straight to reading', async () => {
    await render(<CreateLesson sampleAllowed />);
    await ready();
    useSample();
    fireEvent.click(readButton());
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/t/lessons/$id/analyze', params: { id: 'l1' } }));
    expect(api.registerMaterial).toHaveBeenCalledWith('l1', { sample: true }, expect.any(String));
    expect(api.getUploadUrl).not.toHaveBeenCalled();
  });

  it('a refusal keeps the inputs, explains why, and does not create a second lesson', async () => {
    vi.mocked(api.registerMaterial).mockRejectedValueOnce(new api.ApiError(422, 'TOO_MANY_PAGES'));
    await render(<CreateLesson sampleAllowed />);
    await ready();
    useSample();
    type(/Lesson title/, 'My title');
    fireEvent.click(readButton());
    expect(await screen.findByText(/longer than 10 pages/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose another file' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Lesson title/)).toHaveValue('My title');
    fireEvent.click(readButton());
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(api.createLesson).toHaveBeenCalledTimes(1);
  });
});

describe('T2', () => {
  const job = (over: Partial<JobDTO>): JobDTO => ({ id: 'j', type: 'PARSE', status: 'RUNNING', steps: [{ label: 'One', status: 'DONE' }, { label: 'Two', status: 'DONE' }, { label: 'Three', status: 'RUNNING' }], ...over }) as JobDTO;

  beforeEach(() => {
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', stage: 'CLARIFY', activeJobId: 'j' } as LessonDTO);
  });

  it('resumes from the current job step', async () => {
    vi.mocked(api.getJob).mockResolvedValue(job({}));
    await render(<AnalyzePage />);
    expect(await screen.findByText('2 of 3 steps')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Running' })).toBeInTheDocument();
  });

  it('shows thoughts with their time, keeps them open when the step finishes, and lets the teacher fold them', async () => {
    const trace = [{ step: 'One', at: 12, title: 'Reading', text: 'Page one.' }, { step: 'Three', at: 75, title: 'Comparing', text: 'The shares add up.' }];
    vi.mocked(api.getJob).mockResolvedValue(job({ trace }));
    await render(<AnalyzePage />);
    expect(await screen.findByText('Comparing')).toBeVisible();
    expect(screen.getByText('1:15')).toBeInTheDocument();
    const fold = screen.getByRole('button', { name: 'Hide 1 thought' });
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Reading')).toBeVisible();
    fireEvent.click(fold);
    expect(screen.getByRole('button', { name: 'Show 1 thought' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows the AI busy countdown under the step that waits', async () => {
    vi.mocked(api.getJob).mockResolvedValue(job({ waits: [{ step: 'Three', attempt: 2, of: 4, retryAt: new Date(Date.now() + 30_500).toISOString() }] }));
    await render(<AnalyzePage />);
    expect(await screen.findByText(/The AI is busy right now\. Trying again in 0:[23]\d \(try 2 of 4\)/)).toBeInTheDocument();
  });

  it('the waiting line no longer says the tab can be closed', async () => {
    vi.mocked(api.getJob).mockResolvedValue(job({}));
    await render(<AnalyzePage />);
    expect(await screen.findByText(/up to 6 minutes/)).toBeInTheDocument();
    expect(screen.queryByText(/close this tab/)).toBeNull();
  });

  it('Stop analysis cancels and returns to T1', async () => {
    vi.mocked(api.getJob).mockResolvedValue(job({}));
    vi.mocked(api.cancelJob).mockResolvedValue(job({ status: 'CANCELLED' }));
    await render(<AnalyzePage />);
    await screen.findByText('2 of 3 steps');
    fireEvent.click(screen.getByRole('button', { name: 'Stop analysis' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/t/lessons/new' }));
  });

  it('a finished job stays on the page, counts the points, and Continue opens Check material', async () => {
    vi.mocked(api.getJob).mockResolvedValue(job({ status: 'DONE', steps: [{ label: 'One', status: 'DONE' }] } as Partial<JobDTO>));
    vi.mocked(api.getSourceReview).mockResolvedValue(review({ issues: [issue('iss1'), issue('iss2'), issue('iss3', { state: 'EXCLUDED' })] }));
    await render(<AnalyzePage />);
    expect(await screen.findByRole('heading', { name: 'LOGINA has read your material' })).toBeInTheDocument();
    expect(await screen.findByText(/It found 2 points that need your decision/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop analysis' })).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/t/lessons/$id/check', params: { id: 'l1' } }));
  });

  it('with nothing to decide the page says so', async () => {
    vi.mocked(api.getJob).mockResolvedValue(job({ status: 'DONE' }));
    vi.mocked(api.getSourceReview).mockResolvedValue(review({ issues: [] }));
    await render(<AnalyzePage />);
    expect(await screen.findByText(/Nothing needs your decision/)).toBeInTheDocument();
  });

  it('once finished, every thought sits in one fold that starts closed', async () => {
    const trace = [{ step: 'One', at: 12, title: 'Reading', text: 'Page one.' }, { step: 'Three', at: 75, title: 'Comparing', text: 'The shares add up.' }];
    vi.mocked(api.getJob).mockResolvedValue(job({ status: 'DONE', trace }));
    await render(<AnalyzePage />);
    const fold = await screen.findByRole('button', { name: 'Show what LOGINA was thinking (2 notes)' });
    expect(screen.queryByText('Comparing')).toBeNull();
    fireEvent.click(fold);
    expect(screen.getByText('Reading')).toBeVisible();
    expect(screen.getByText('Comparing')).toBeVisible();
  });

  it('the finished page stays put when the lesson no longer has a job running', async () => {
    vi.mocked(api.getJob).mockResolvedValue(job({ status: 'DONE' }));
    await render(<AnalyzePage />);
    await screen.findByRole('button', { name: 'Continue' });
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', stage: 'CLARIFY' } as LessonDTO);
    await queryClientFor().invalidateQueries();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole('heading', { name: 'LOGINA has read your material' })).toBeInTheDocument();
  });

  it('a failed job shows the reason and Try again', async () => {
    vi.mocked(api.getJob).mockResolvedValue(job({ status: 'FAILED', errorCode: 'UNREADABLE' } as Partial<JobDTO>));
    await render(<AnalyzePage />);
    expect(await screen.findByText("We couldn't read any text in this file.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('a language question pauses and offers both choices', async () => {
    vi.mocked(api.getJob).mockResolvedValue(job({ status: 'NEEDS_INPUT', question: { kind: 'LANGUAGE_MISMATCH', detected: 'vi', chosen: 'en' } }));
    await render(<AnalyzePage />);
    expect(await screen.findByRole('button', { name: 'Use Vietnamese' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep English' })).toBeInTheDocument();
  });
});

describe('a lesson with no job', () => {
  it('a lesson that never finished analysis offers to start again', async () => {
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', stage: 'CREATE' } as LessonDTO);
    await render(<AnalyzePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Read my material' }));
    await waitFor(() => expect(api.startAnalyze).toHaveBeenCalledWith('l1', expect.any(String)));
  });

  it('Check material with no analysis behind it offers the same, not a blank page', async () => {
    vi.mocked(api.getSourceReview).mockRejectedValue(new api.ApiError(404, 'NOT_FOUND'));
    await render(<CheckPage />);
    expect(await screen.findByRole('button', { name: 'Read my material' })).toBeInTheDocument();
  });
});

describe('Check material', () => {
  const two = [{ id: 'sug1', text: 'A suggestion', sourceRef: 'p. 8' }, { id: 'sug2', text: 'Another', sourceRef: 'p. 9' }];
  const resolved = (action: object) => waitFor(() => expect(api.resolveIssue).toHaveBeenCalledWith('l1', 'iss1', { ...action, baseVersion: 4 }, expect.any(String)));

  it('each point says how much it matters, and every one shows', async () => {
    vi.mocked(api.getSourceReview).mockResolvedValue(review({ issues: ['iss1', 'iss2', 'iss3', 'iss4', 'iss5'].map((id) => issue(id, id === 'iss5' ? { severity: 'REVIEW' } : {})) }));
    await render(<CheckPage />);
    expect(await screen.findAllByText(/^Bubble iss/)).toHaveLength(5);
    expect(screen.getAllByText('Must decide')).toHaveLength(4);
    expect(screen.getAllByText('Worth a look')).toHaveLength(1);
    expect(screen.getByText('5 points still need your decision.')).toBeInTheDocument();
  });

  it('Accept suggestion sends the picked suggestion; the arrow keys move between them', async () => {
    vi.mocked(api.getSourceReview).mockResolvedValue(review({ issues: [issue('iss1', { suggestions: two })] }));
    await render(<CheckPage />);
    const radios = within(await screen.findByRole('radiogroup')).getAllByRole('radio');
    expect(radios[0]).toBeChecked();
    expect(screen.getAllByText(/LOGINA suggests this/)).toHaveLength(1);
    act(() => radios[0]!.focus());
    fireEvent.keyDown(radios[0]!, { key: 'ArrowDown' });
    await waitFor(() => expect(radios[1]).toBeChecked());
    fireEvent.click(screen.getByRole('button', { name: 'Accept suggestion' }));
    await resolved({ action: 'USE_SUGGESTION', suggestionId: 'sug2' });
  });

  it('a point with no suggestion shows how LOGINA reads it, and accepting confirms that', async () => {
    vi.mocked(api.getSourceReview).mockResolvedValue(review({ issues: [issue('iss1', { suggestions: [] })] }));
    await render(<CheckPage />);
    expect(await screen.findByText('Shares only')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accept suggestion' }));
    await resolved({ action: 'CONFIRM' });
  });

  it('Change it starts from the picked suggestion and saves the words of the teacher', async () => {
    await render(<CheckPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change it' }));
    const box = screen.getByLabelText('What the tasks should say');
    expect(box).toHaveValue('A suggestion');
    expect(hasUnsavedText()).toBe(false);
    fireEvent.change(box, { target: { value: 'New wording' } });
    expect(hasUnsavedText()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await resolved({ action: 'EDIT', text: 'New wording' });
  });

  it('Leave this out takes one click', async () => {
    await render(<CheckPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Leave this out' }));
    await resolved({ action: 'EXCLUDE', excludeReason: 'The teacher left this out of the lesson.' });
  });

  it('a decided point folds to one line with what was decided, and Change opens it again', async () => {
    vi.mocked(api.getSourceReview).mockResolvedValue(review({ issues: [issue('iss1', { state: 'CONFIRMED', resolution: { text: 'use shares only' } as never }), issue('iss2', { state: 'EXCLUDED' })] }));
    await render(<CheckPage />);
    expect(await screen.findByText('Decided.')).toBeInTheDocument();
    expect(screen.getByText('Use shares only')).toBeInTheDocument();
    expect(screen.getByText('Left out.')).toBeInTheDocument();
    expect(screen.queryByRole('article')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change point 1' }));
    await resolved({ action: 'REOPEN' });
  });

  it('pointing at a card lights its passage', async () => {
    await render(<CheckPage />);
    fireEvent.mouseEnter((await screen.findByText('Bubble iss1')).closest('article')!);
    expect(screen.getByTestId('paragraph-p1')).toHaveClass('lit');
  });

  it('approval waits for every point, not only the ones that must be decided', async () => {
    vi.mocked(api.getSourceReview).mockResolvedValue(review({ issues: [issue('iss1', { severity: 'REVIEW' })], approveReady: true }));
    await render(<CheckPage />);
    expect(await screen.findByText('1 point still needs your decision.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve the material' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /The 1 fact/ })).toHaveAttribute('aria-expanded', 'false');
  });

  const decided = (over: Partial<SourceReviewDTO> = {}) => review({ issues: [issue('iss1', { state: 'CONFIRMED' })], approveReady: true, blockersRemaining: 0, ...over });

  it('once every point is decided the facts open and the material can be approved', async () => {
    vi.mocked(api.getSourceReview).mockResolvedValue(decided());
    vi.mocked(api.approveSource).mockResolvedValue({ sourceModelVersionId: 's', version: 1, jobId: 'j' });
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', stage: 'SOURCE_REVIEW' } as LessonDTO);
    await render(<CheckPage />);
    expect(await screen.findByText('The share fell.')).toBeVisible();
    expect(screen.getByText('All found in your material')).toBeInTheDocument();
    const before = vi.mocked(api.getLesson).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Approve the material' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/t/lessons/$id/tasks', params: { id: 'l1' } }));
    expect(api.approveSource).toHaveBeenCalledWith('l1', 4, expect.any(String));
    /** The running job is loaded before the Tasks page opens. */
    expect(vi.mocked(api.getLesson).mock.calls.length).toBeGreaterThan(before);
    expect(vi.mocked(api.getLesson).mock.invocationCallOrder.at(-1)!).toBeLessThan(navigate.mock.invocationCallOrder[0]!);
  });

  it('a fact with no place in the material is counted, and approval says why it waits', async () => {
    vi.mocked(api.getSourceReview).mockResolvedValue(decided({ approveReady: false, summaryClaims: [{ id: 'c1', wording: 'The share fell.', evidenceSnippet: 'it fell', locator: '', status: 'VERIFIED' }] as never }));
    await render(<CheckPage />);
    expect(await screen.findByText('1 not found in your material')).toBeInTheDocument();
    expect(screen.getByText(/cannot be approved yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve the material' })).toBeDisabled();
  });

  it('an approved material is read only and leads to the tasks', async () => {
    vi.mocked(api.getLesson).mockResolvedValue({ id: 'l1', stage: 'GENERATE_PREVIEW' } as LessonDTO);
    vi.mocked(api.getSourceReview).mockResolvedValue(decided());
    await render(<CheckPage />);
    expect(await screen.findByRole('link', { name: 'Go to your tasks' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change point 1' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Approve the material' })).toBeNull();
  });

  it('material read by AI shows the notice, the quoted words and the original file', async () => {
    vi.mocked(api.getSourceReview).mockResolvedValue(decided({ readByAI: true }));
    await render(<CheckPage />);
    expect(await screen.findByText(/LOGINA read this file with AI/)).toBeInTheDocument();
    expect(screen.getByText('it fell')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Open the original file' })).toBeInTheDocument();
  });
});
