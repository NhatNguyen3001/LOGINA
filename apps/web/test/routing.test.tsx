import type { MeDTO } from '@logina/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Consent } from '@/features/student/Consent';
import { ConsentRoute } from '@/features/student/ConsentRoute';
import { DemoMenu } from '@/components/logina/DemoMenu';
import { ResetRun } from '@/components/logina/ResetRun';
import { TeacherShell } from '@/components/logina/TeacherShell';
import { EntryPage } from '@/features/entry/EntryPage';
import { LessonsHome } from '@/features/lessons/LessonsHome';
import { OpenAssignment } from '@/features/student/OpenAssignment';
import { stagePath } from '@/features/lessons/stage-path';
import * as api from '@/lib/api';
import { renderWithI18n } from './utils';

const navigate = vi.fn();
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  useNavigate: () => navigate,
  useParams: () => ({ id: 'asg1' }),
  Link: ({ to, children, className, 'aria-label': label }: { to: string; children: React.ReactNode; className?: string; 'aria-label'?: string }) => <a href={to} className={className} aria-label={label}>{children}</a>,
  Navigate: ({ to }: { to: string }) => <p>{`redirect ${to}`}</p>,
}));
vi.mock('@/lib/api', async (original) => ({ ...(await original<object>()), resetAttempt: vi.fn(), demoReset: vi.fn(), getLessons: vi.fn(), getLesson: vi.fn(), getMyAssignments: vi.fn(), getMe: vi.fn(), sendConsent: vi.fn(), getDemoSnapshots: vi.fn(), startAttempt: vi.fn(async () => ({ attemptId: 'att', status: 'NOT_STARTED', slots: [{ slot: 'Q1', phase: 'REASON' }] })) }));
vi.mock('@/lib/auth', () => ({ ensureSession: vi.fn(async () => {}), idToken: vi.fn(async () => 't'), renewSession: vi.fn(async () => {}) }));

const withQuery = (ui: React.ReactElement) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>;

const me = { uid: 'u', role: 'demo', displayName: 'x', schoolId: 's', classIds: ['c'], uiLocale: 'en', demoMenu: true, consentRequired: true, researchEnabled: true, currentConsentVersion: '2026-11-v1' } as MeDTO;

beforeEach(() => {
  navigate.mockReset();
  vi.mocked(api.getMe).mockResolvedValue(me);
  vi.mocked(api.getDemoSnapshots).mockResolvedValue({ snapshots: [{ stepId: 't07', label: 'T7 · Matching Preview' }] });
});

describe('entry', () => {
  it('shows two equal buttons and the demo line, with no sign-in form', async () => {
    await renderWithI18n(withQuery(<EntryPage />));
    const teacher = screen.getByRole('button', { name: 'Try as teacher' });
    const student = screen.getByRole('button', { name: 'Try as student' });
    expect(teacher.className).toBe(student.className);
    expect(screen.getByText(/This is a demo without accounts/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
    expect(screen.queryByText(/sign out/i)).toBeNull();
  });

  it('Try as student opens the newest assignment', async () => {
    vi.mocked(api.getMyAssignments).mockResolvedValue({ assignments: [{ assignmentId: 'asg1', lessonTitle: 'L', teacherName: 'T', status: 'NOT_STARTED' }] });
    await renderWithI18n(withQuery(<EntryPage />));
    fireEvent.click(screen.getByRole('button', { name: 'Try as student' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/s/assignments/$id', params: { id: 'asg1' } }));
  });

  it('works in Vietnamese', async () => {
    await renderWithI18n(withQuery(<EntryPage />), { lang: 'vi' });
    expect(screen.getByRole('button', { name: 'Dùng thử với vai trò giáo viên' })).toBeInTheDocument();
  });

  it('Start fresh asks first, then resets this browser and says so', async () => {
    vi.mocked(api.demoReset).mockResolvedValue({ ok: true });
    await renderWithI18n(withQuery(<EntryPage />));
    fireEvent.click(screen.getByRole('button', { name: 'Start fresh' }));
    expect(api.demoReset).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, start fresh' }));
    expect(await screen.findByText('Done. This browser has a new copy of the demo.')).toBeInTheDocument();
    expect(api.demoReset).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('Start fresh can be cancelled, and nothing is reset', async () => {
    vi.mocked(api.demoReset).mockClear();
    await renderWithI18n(withQuery(<EntryPage />));
    fireEvent.click(screen.getByRole('button', { name: 'Start fresh' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(api.demoReset).not.toHaveBeenCalled();
  });

  it('the picture of the teacher side names the three steps, with no raw text keys', async () => {
    const { container } = await renderWithI18n(withQuery(<EntryPage />));
    expect([...container.querySelectorAll('.mini-l')].map((name) => name.textContent)).toEqual(['Add material', 'Check material', 'Tasks']);
    expect(container.textContent).not.toMatch(/\b(teacher|student|entry|common)\.\w+/);
  });

  it('says in one line under the logo what LOGINA is', async () => {
    await renderWithI18n(withQuery(<EntryPage />));
    const line = screen.getByText("LOGINA turns a teacher's own lesson material into five reasoning tasks, and shows how students' answers change when they think again.");
    expect(line.closest('header')).toBeInTheDocument();
  });
});

describe('lessons', () => {
  it('routes by stage', () => {
    expect(stagePath({ id: 'l', stage: 'SOURCE_REVIEW' })).toBe('/t/lessons/l/check');
    expect(stagePath({ id: 'l', stage: 'ASSIGNED', latestAssignmentId: 'a' })).toBe('/t/assignments/a');
    expect(stagePath({ id: 'l', stage: 'ASSIGNED' })).toBe('/t/lessons/l/tasks');
    expect(stagePath({ id: 'l', stage: 'APPROVE_ASSIGN' })).toBe('/t/lessons/l/tasks');
    expect(stagePath({ id: 'l', stage: 'CLARIFY', activeJobId: 'j' })).toBe('/t/lessons/l/analyze');
  });

  it('home lists uploaded lessons next to Bài 8 with their stage', async () => {
    const base = { updatedAt: '2026-10-31T00:00:00.000Z', primaryClassName: '12A3' };
    vi.mocked(api.getLessons).mockResolvedValue({
      lessons: [
        { ...base, id: 'a', title: 'Bài 8', stage: 'ASSIGNED', aiMode: 'SEEDED', latestAssignmentId: 'x' },
        { ...base, id: 'b', title: 'My file', stage: 'CLARIFY', aiMode: 'LIVE' },
      ],
    });
    await renderWithI18n(withQuery(<LessonsHome />));
    expect(await screen.findByRole('link', { name: /Bài 8/ })).toHaveAttribute('href', '/t/assignments/x');
    expect(screen.getByRole('link', { name: /My file/ })).toHaveAttribute('href', '/t/lessons/b/check');
  });
});

const openMore = async () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More' }), { key: 'Enter' });
  return screen.findByRole('menu');
};

describe('switching sides', () => {
  it('opens the lesson assignment in a new tab with noopener', async () => {
    vi.mocked(api.getLesson).mockResolvedValue({ latestAssignmentId: 'asg9' } as never);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await renderWithI18n(withQuery(<TeacherShell lessonId="l1"><p>Body</p></TeacherShell>));
    fireEvent.click(within(await openMore()).getByRole('menuitem', { name: /Open student view/ }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('/s/assignments/asg9', '_blank', 'noopener'));
  });

  it('with no assigned lesson opens the newest assignment', async () => {
    vi.mocked(api.getMyAssignments).mockResolvedValue({ assignments: [{ assignmentId: 'new1', lessonTitle: 'L', teacherName: 'T', status: 'NOT_STARTED' }] });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await renderWithI18n(withQuery(<TeacherShell><p>Body</p></TeacherShell>));
    fireEvent.click(within(await openMore()).getByRole('menuitem', { name: /Open student view/ }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('/s/assignments/new1', '_blank', 'noopener'));
  });
});

describe('demo menu', () => {
  it('Reset is always available', async () => {
    await renderWithI18n(withQuery(<DemoMenu assignmentId="a" />));
    fireEvent.click(await screen.findByRole('button', { name: 'Explore the demo' }));
    expect(await screen.findByRole('button', { name: 'Reset demo' })).toBeEnabled();
  });

  it('explains each action in plain words, and keeps the jumps usable', async () => {
    vi.mocked(api.getDemoSnapshots).mockResolvedValue({ snapshots: [{ stepId: 'T7', label: 'T7 · Matching Preview' }] });
    await renderWithI18n(withQuery(<DemoMenu assignmentId="a" />));
    fireEvent.click(await screen.findByRole('button', { name: 'Explore the demo' }));
    expect(await screen.findByRole('button', { name: /Matching Preview/ })).toHaveTextContent('See how AI drafted a task');
    expect(screen.getByRole('button', { name: /Simulate a class/ })).toHaveTextContent('Fill tracking with sample students.');
  });

  it('runs the tour on a first visit, and skipping ends it for good', async () => {
    localStorage.removeItem('logina.demoTourSeen');
    await renderWithI18n(withQuery(<DemoMenu assignmentId="a" />));
    expect(await screen.findByRole('heading', { name: 'Your demo menu' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.queryByRole('heading', { name: 'Your demo menu' })).toBeNull();
    expect(localStorage.getItem('logina.demoTourSeen')).toBe('1');
  });

  it('the demo drawer returns focus to its button on Escape', async () => {
    await renderWithI18n(withQuery(<DemoMenu assignmentId="a" />));
    const opener = await screen.findByRole('button', { name: 'Explore the demo' });
    fireEvent.click(opener);
    const drawer = await screen.findByRole('dialog', { name: 'Explore the demo' });
    fireEvent.keyDown(drawer, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Explore the demo' })).toBeNull());
    expect(opener).toHaveFocus();
  });

  it('is hidden when MeDTO.demoMenu is false', async () => {
    vi.mocked(api.getMe).mockResolvedValue({ ...me, demoMenu: false });
    await renderWithI18n(withQuery(<DemoMenu />));
    await waitFor(() => expect(api.getMe).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Explore the demo' })).toBeNull();
  });
});

describe('teacher shell', () => {
  it('the logo goes back to the entry page', async () => {
    await renderWithI18n(withQuery(<TeacherShell><p>Body</p></TeacherShell>));
    expect(screen.getByRole('link', { name: 'logina Home' })).toHaveAttribute('href', '/');
  });

  it('has one top bar like the student side: the lesson, the three steps, and the rest behind More', async () => {
    vi.mocked(api.getLesson).mockResolvedValue({ title: 'Lesson 8' } as never);
    const { container } = await renderWithI18n(withQuery(<TeacherShell lessonId="l1" step={1}><p>Body</p></TeacherShell>));
    const bar = screen.getByRole('banner');
    expect(container.querySelector('aside')).toBeNull();
    expect(await within(bar).findByText('Lesson 8')).toBeInTheDocument();
    expect(within(bar).getByRole('navigation', { name: 'Your progress' })).toHaveTextContent('Check material');
    expect(await within(bar).findByRole('button', { name: 'Explore the demo' })).toBeInTheDocument();
    fireEvent.click(within(await openMore()).getByRole('menuitem', { name: 'Lesson sets' }));
    expect(navigate).toHaveBeenCalledWith({ to: '/t/lessons' });
  });

  it('pages outside a lesson set show no steps', async () => {
    await renderWithI18n(withQuery(<TeacherShell><p>Body</p></TeacherShell>));
    expect(screen.queryByRole('navigation', { name: 'Your progress' })).toBeNull();
  });
});

describe('reset run', () => {
  it('Reset asks before clearing and Cancel changes nothing', async () => {
    const onOpenChange = vi.fn();
    await renderWithI18n(withQuery(<ResetRun attemptId="att1" open onOpenChange={onOpenChange} />));
    const ask = await screen.findByRole('alertdialog', { name: 'Start over?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(api.resetAttempt).not.toHaveBeenCalled();
  });
});

describe('opening an assignment', () => {
  it('keeps the participant code on screen until the student continues', async () => {
    vi.mocked(api.sendConsent).mockResolvedValue({ consent: 'AGREED', participantCode: 'P-7K2M' });
    vi.mocked(api.getMe).mockResolvedValueOnce({ ...me, consentRequired: true }).mockResolvedValue({ ...me, consentRequired: false, participantCode: 'P-7K2M' });
    await renderWithI18n(withQuery(<OpenAssignment />));
    fireEvent.click(await screen.findByRole('button', { name: 'I agree' }));
    expect(await screen.findByText('P-7K2M')).toBeInTheDocument();
    await waitFor(() => expect(api.getMe).toHaveBeenCalledTimes(2));
    expect(screen.getByText('P-7K2M')).toBeInTheDocument();
    expect(api.startAttempt).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue to the tasks' }));
    await waitFor(() => expect(api.startAttempt).toHaveBeenCalled());
  });
});

describe('a student link that is gone', () => {
  it('says the link is no longer available and leads back to the lesson sets', async () => {
    vi.mocked(api.getMe).mockResolvedValue({ ...me, consentRequired: false });
    vi.mocked(api.startAttempt).mockRejectedValueOnce(new api.ApiError(404, 'NOT_FOUND'));
    await renderWithI18n(withQuery(<OpenAssignment />));
    expect(await screen.findByRole('heading', { level: 1, name: 'This link is no longer available.' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to your lesson sets' })).toBeInTheDocument();
  });
});

describe('research off', () => {
  const off = { ...me, consentRequired: true, researchEnabled: false };

  it('opening an assignment goes straight to the first task, with no consent step and nothing sent', async () => {
    vi.mocked(api.getMe).mockResolvedValue(off);
    await renderWithI18n(withQuery(<OpenAssignment />));
    await waitFor(() => expect(api.startAttempt).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'I agree' })).toBeNull();
    expect(api.sendConsent).not.toHaveBeenCalled();
    expect(await screen.findByText('redirect /s/attempts/$id/$slot')).toBeInTheDocument();
  });

  it('the consent address sends the student on to the assignments', async () => {
    vi.mocked(api.getMe).mockResolvedValue(off);
    await renderWithI18n(withQuery(<ConsentRoute />));
    expect(await screen.findByText('redirect /s/assignments')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I agree' })).toBeNull();
    expect(api.sendConsent).not.toHaveBeenCalled();
  });

  it('the consent address shows an error with a retry when the profile cannot load', async () => {
    vi.mocked(api.getMe).mockRejectedValueOnce(new Error('down')).mockResolvedValue(off);
    await renderWithI18n(withQuery(<ConsentRoute />));
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByRole('button', { name: 'I agree' })).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByText('redirect /s/assignments')).toBeInTheDocument();
    expect(api.getMe).toHaveBeenCalledTimes(2);
  });

  it('with research on the consent address still shows the consent step', async () => {
    await renderWithI18n(withQuery(<ConsentRoute />));
    expect(await screen.findByRole('button', { name: 'I agree' })).toBeInTheDocument();
  });
});

describe('consent details', () => {
  it('the study details live in the privacy policy, one link away', async () => {
    await renderWithI18n(withQuery(<Consent onDone={() => {}} />));
    const link = await screen.findByRole('link', { name: 'Read the full privacy policy' });
    expect(link).toHaveAttribute('href', '/privacy');
    expect(link).toHaveClass('policy-link');
    expect(screen.queryByRole('button', { name: 'Where the data goes' })).toBeNull();
    for (const text of [/Q5/, /withdraw/]) expect(screen.getAllByText(text, { ignore: 'script' }).length).toBeGreaterThan(0);
  });
});

describe('consent', () => {
  it('agreeing is the only action and the text covers the study', async () => {
    await renderWithI18n(withQuery(<Consent onDone={() => {}} />));
    await screen.findByRole('button', { name: 'I agree' });
    expect(screen.queryByRole('button', { name: /No thanks/ })).toBeNull();
    for (const text of [/Q5/, /withdraw/]) expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Read the full privacy policy' })).toHaveAttribute('href', '/privacy');
  });

  it('agree sends the current version and shows the participant code', async () => {
    vi.mocked(api.sendConsent).mockResolvedValue({ consent: 'AGREED', participantCode: 'P-7K2M' });
    await renderWithI18n(withQuery(<Consent onDone={() => {}} />));
    fireEvent.click(await screen.findByRole('button', { name: 'I agree' }));
    expect(await screen.findByText('P-7K2M')).toBeInTheDocument();
    expect(vi.mocked(api.sendConsent).mock.calls[0]?.[0]).toEqual({ consentVersion: '2026-11-v1', choice: 'AGREED' });
  });

});
