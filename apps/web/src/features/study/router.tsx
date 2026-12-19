import { createRootRoute, createRoute, createRouter, Outlet, redirect, type RouterHistory } from '@tanstack/react-router';
import { StudyLayout } from './layout/StudyLayout';
import { AboutScreen, PrivacyScreen } from './screens/end';
import { SystemScreen } from './screens/system';
import { StudyRouteGuard } from './api/guard';
import { ConsentRoute, InstructionsRoute, LandingRoute } from './screens/entry-routes';
import { TaskRoute } from './task/TaskRoute';
import { EvaluationRoute } from './lifecycle/EvaluationRoute';
import { PausedRoute } from './lifecycle/PausedRoute';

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
  const participants = {
    '/study': LandingRoute,
    '/study/consent': ConsentRoute,
    '/study/instructions': InstructionsRoute,
    '/study/task': TaskRoute,
    '/study/evaluation': EvaluationRoute,
    '/study/paused': PausedRoute,
    '/study/debrief': Unavailable,
    '/study/final-consent': Unavailable,
    '/study/complete': Unavailable,
  } as const;
  const routes = [
    index,
    ...Object.entries(participants).map(([path, Screen]) => createRoute({ getParentRoute: () => root, path, component: () => <StudyRouteGuard><Screen /></StudyRouteGuard> })),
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
