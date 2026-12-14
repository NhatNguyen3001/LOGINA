import type { SessionView } from './public.js';

export const STUDY_WEB_ROUTES = [
  '/study',
  '/study/consent',
  '/study/instructions',
  '/study/task',
  '/study/evaluation',
  '/study/paused',
  '/study/debrief',
  '/study/final-consent',
  '/study/complete',
  '/study/about',
  '/privacy',
] as const;
export type StudyWebRoute = (typeof STUDY_WEB_ROUTES)[number];

/**
 * The one place that decides which screen a session belongs on (R-12). Call it after every
 * session response; never infer the screen from local state. `null` = this browser has no session.
 * '/study/consent' and '/study/about' are reached only by navigation, never returned here.
 */
export function routeFor(session: SessionView | null): StudyWebRoute {
  if (session === null) return '/study';
  if (session.access === 'BLOCKED') return '/study/complete';
  if (session.status === 'PAUSED') return '/study/paused';
  switch (session.stage) {
    case 'INSTRUCTIONS':
      return '/study/instructions';
    case 'TASK':
      return '/study/task';
    case 'EVALUATION':
      return '/study/evaluation';
    case 'DEBRIEF':
      return '/study/debrief';
    case 'FINAL_CONSENT':
      return '/study/final-consent';
    case 'COMPLETE':
      return '/study/complete';
  }
}
