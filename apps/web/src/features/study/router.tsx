import { createRootRoute, createRoute, createRouter, Outlet, redirect, type RouterHistory } from '@tanstack/react-router';
import { StudyLayout } from './layout/StudyLayout';
import { AboutScreen, PrivacyScreen } from './screens/end';
import { SystemScreen } from './screens/system';
import { StudyRouteGuard } from './api/guard';

function Unavailable() {
  return <StudyLayout><SystemScreen state="closed" /></StudyLayout>;
}

function StudyError() {
  return <StudyLayout><SystemScreen state="error" /></StudyLayout>;
}

function StudyNotFound() {
  return <StudyLayout><SystemScreen state="notFound" /></StudyLayout>;
}

export function createStudyRouter({ history }: { history?: RouterHistory } = {}) {
  const root = createRootRoute({ component: Outlet });
  const index = createRoute({ getParentRoute: () => root, path: '/', beforeLoad: () => { throw redirect({ to: '/study' }); } });
  const paths = [
    '/study', '/study/consent', '/study/instructions', '/study/task', '/study/evaluation',
    '/study/paused', '/study/debrief', '/study/final-consent', '/study/complete',
  ] as const;
  const routes = [
    index,
    ...paths.map((path) => createRoute({ getParentRoute: () => root, path, component: () => <StudyRouteGuard><Unavailable /></StudyRouteGuard> })),
    createRoute({ getParentRoute: () => root, path: '/study/about', component: () => <StudyLayout><AboutScreen /></StudyLayout> }),
    createRoute({ getParentRoute: () => root, path: '/privacy', component: () => <StudyLayout><PrivacyScreen /></StudyLayout> }),
  ];
  const gallery = import.meta.env.DEV
    ? createRoute({
      getParentRoute: () => root,
      path: '/study/_gallery',
    }).lazy(() => import('./dev/Gallery').then((module) => module.Route))
    : undefined;
  return createRouter({
    routeTree: root.addChildren([...routes, ...(gallery ? [gallery] : [])]),
    ...(history && { history }),
    defaultErrorComponent: StudyError,
    defaultNotFoundComponent: StudyNotFound,
  });
}
