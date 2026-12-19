import { QueryClient } from '@tanstack/react-query';
import { studyExamples as ex } from '@logina/contracts/examples';
import { expect, it } from 'vitest';
import { redirectForStudy } from '@/features/study/api/guard';
import { applySession, studySessionKey } from '@/features/study/api/session';

it('F-02.5 refuses an older session response', () => {
  const query = new QueryClient();
  expect(applySession(query, ex.taskQ1Initial.session)).toBe('applied');
  expect(applySession(query, ex.sessionCreated.session)).toBe('stale');
  expect(query.getQueryData(studySessionKey)).toEqual(ex.taskQ1Initial.session);
});

it('F-02.6 follows routeFor precedence and all public exceptions', () => {
  expect(redirectForStudy('/study', { ...ex.paused.session, access: 'BLOCKED' }, null)).toBe('/study/complete');
  expect(redirectForStudy('/study/task', ex.paused.session, null)).toBe('/study/paused');
  expect(redirectForStudy('/study/task', ex.sessionCreated.session, null)).toBe('/study/instructions');
  expect(redirectForStudy('/study/consent', null, null)).toBe('/study');
  expect(redirectForStudy('/study/consent', null, { isAdult: true, isUniversityStudent: true })).toBeNull();
  expect(redirectForStudy('/study/consent', ex.sessionCreated.session, null)).toBe('/study/instructions');
  for (const path of ['/privacy', '/study/about', '/study/_gallery']) {
    expect(redirectForStudy(path, ex.sessionCreated.session, null)).toBeNull();
  }
});
