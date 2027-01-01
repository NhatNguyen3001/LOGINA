import { Toast } from '@/components/logina/Toast';
import { Navigate, Outlet, createRootRoute, createRoute, createRouter, useLocation, useParams } from '@tanstack/react-router';
import { Suspense, useEffect, type ComponentType } from 'react';
import { lazyScreen } from '@/lib/lazy-screen';
import { UpdateBar } from '@/components/logina/UpdateBar';
import { WakeNote } from '@/components/logina/WakeNote';
import { CrashScreen, NotFoundScreen } from '@/components/logina/CrashScreen';
import { startUpdateChecks } from '@/lib/app-version';
import { LoadingSkeleton } from '@/components/logina/LoadingSkeleton';
import { EntryPage } from '@/features/entry/EntryPage';
import type { Step } from '@/components/logina/TeacherTracker';

const screen = lazyScreen;

const TeacherShell = screen(() => import('@/components/logina/TeacherShell'), 'TeacherShell');
const LegalPage = screen(() => import('@/features/legal/LegalPage'), 'LegalPage');
const AnalyzePage = screen(() => import('@/features/lessons/AnalyzePage'), 'AnalyzePage');
const CreateLesson = screen(() => import('@/features/lessons/CreateLesson'), 'CreateLesson');
const LessonRedirect = screen(() => import('@/features/lessons/LessonRedirect'), 'LessonRedirect');
const LessonsHome = screen(() => import('@/features/lessons/LessonsHome'), 'LessonsHome');
const TracePage = screen(() => import('@/features/tracking/TracePage'), 'TracePage');
const TrackingPage = screen(() => import('@/features/tracking/TrackingPage'), 'TrackingPage');
const LogicPage = screen(() => import('@/features/tasks/LogicPage'), 'LogicPage');
const PreviewPage = screen(() => import('@/features/tasks/PreviewPage'), 'PreviewPage');
const TasksPage = screen(() => import('@/features/tasks/TasksPage'), 'TasksPage');
const SourceEditPage = screen(() => import('@/features/source/SourceEditPage'), 'SourceEditPage');
const CheckPage = screen(() => import('@/features/source/CheckPage'), 'CheckPage');
const Consent = screen(() => import('@/features/student/ConsentRoute'), 'ConsentRoute');
const OpenAssignment = screen(() => import('@/features/student/OpenAssignment'), 'OpenAssignment');
const ResultDetail = screen(() => import('@/features/student/ResultSet'), 'ResultDetail');
const ResultSet = screen(() => import('@/features/student/ResultSet'), 'ResultSet');
const StudentHome = screen(() => import('@/features/student/StudentHome'), 'StudentHome');
const TaskRunner = screen(() => import('@/features/student/TaskRunner'), 'TaskRunner');

function Root() {
  useEffect(() => startUpdateChecks(), []);
  /** The first page shows the wait beside its own buttons. */
  const atEntry = useLocation({ select: ({ pathname }) => pathname === '/' });
  return (
    <>
      <UpdateBar />
      {atEntry ? null : <WakeNote />}
      <Outlet />
      <Toast />
    </>
  );
}

const rootRoute = createRootRoute({ component: Root, errorComponent: CrashScreen, notFoundComponent: NotFoundScreen });

type Screen = ComponentType;

const page = (path: string, Content: Screen) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    component: () => (
      <Suspense fallback={<div className="p-6"><LoadingSkeleton /></div>}>
        <Content />
      </Suspense>
    ),
  });

/** Wraps a screen in the teacher shell. A lesson route passes its ID, for the lesson's name and its student view, and its step of the three. */
const teacher = (path: string, Screen: Screen, step?: Step) =>
  page(path, () => {
    const { id } = useParams({ strict: false }) as { id?: string };
    return (
      <TeacherShell step={step} {...(id && path.startsWith('/t/lessons/') ? { lessonId: id } : {})}>
        <Screen />
      </TeacherShell>
    );
  });

/** Addresses from before the three-step path, so old links and bookmarks still open the right step. */
const moved = (path: string, to: '/t/lessons/$id/check' | '/t/lessons/$id/tasks') =>
  page(path, () => {
    const { id } = useParams({ strict: false }) as { id: string };
    return <Navigate to={to} params={{ id }} replace />;
  });

const routeTree = rootRoute.addChildren([
  page('/', EntryPage),
  page('/privacy', () => <LegalPage doc="privacy" />),
  page('/quyen-rieng-tu', () => <LegalPage doc="privacy" />),
  page('/terms', () => <LegalPage doc="terms" />),
  page('/dieu-khoan', () => <LegalPage doc="terms" />),
  page('/accessibility', () => <LegalPage doc="accessibility" />),
  page('/tro-nang', () => <LegalPage doc="accessibility" />),
  teacher('/t/lessons', LessonsHome),
  teacher('/t/lessons/new', () => <CreateLesson />, 0),
  teacher('/t/lessons/$id', LessonRedirect),
  teacher('/t/lessons/$id/analyze', AnalyzePage, 1),
  teacher('/t/lessons/$id/check', CheckPage, 1),
  moved('/t/lessons/$id/clarify', '/t/lessons/$id/check'),
  moved('/t/lessons/$id/source', '/t/lessons/$id/check'),
  teacher('/t/lessons/$id/source/edit', SourceEditPage, 1),
  teacher('/t/lessons/$id/tasks', TasksPage, 2),
  teacher('/t/lessons/$id/tasks/$slot', PreviewPage, 2),
  teacher('/t/lessons/$id/tasks/$slot/logic', LogicPage, 2),
  moved('/t/lessons/$id/approve', '/t/lessons/$id/tasks'),
  moved('/t/lessons/$id/assign', '/t/lessons/$id/tasks'),
  page('/t/assignments/$id', () => {
    const { id } = useParams({ strict: false }) as { id: string };
    return (
      <TeacherShell assignmentId={id}>
        <TrackingPage />
      </TeacherShell>
    );
  }),
  teacher('/t/attempts/$id/trace/$slot', TracePage),
  page('/s/thong-bao', Consent),
  page('/s/assignments', StudentHome),
  page('/s/assignments/$id', OpenAssignment),
  page('/s/attempts/$id/results', ResultSet),
  page('/s/attempts/$id/results/$slot', ResultDetail),
  page('/s/attempts/$id/$slot', TaskRunner),
]);

export const router = createRouter({ routeTree, scrollRestoration: true, defaultErrorComponent: CrashScreen, defaultNotFoundComponent: NotFoundScreen });
