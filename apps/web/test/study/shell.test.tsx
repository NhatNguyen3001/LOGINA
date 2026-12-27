import { createMemoryHistory } from '@tanstack/react-router';
import { describe, expect, it, vi } from 'vitest';
import { createStudyRouter } from '@/features/study/router';
import { readStudyConfig } from '@/features/study/config';

describe('study shell', () => {
  it('F-01.1 exposes the study routes and redirects / to /study', async () => {
    const router = createStudyRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
    expect(Object.keys(router.routesByPath).sort()).toEqual([
      '/', '/privacy', '/study', '/study/_gallery', '/study/about', '/study/complete',
      '/study/consent', '/study/debrief', '/study/evaluation', '/study/final-consent',
      '/study/instructions', '/study/paused', '/study/task',
    ].sort());
    await router.load();
    expect(router.state.location.pathname).toBe('/study');
    expect(router.state.matches.at(-1)?.routeId).toBe('/study');
  });

  it('F-01.6 importing study i18n sets the document language and uses only Vietnamese', async () => {
    vi.resetModules();
    document.documentElement.lang = 'en';
    const { studyI18n, studyI18nReady } = await import('@/features/study/i18n');
    expect(document.documentElement.lang).toBe('vi');
    await studyI18nReady;
    expect(studyI18n.languages).toEqual(['vi']);
    expect(studyI18n.t('study.common.privacy')).toBe('Quyền riêng tư');
  });

  it('uses documented tuning defaults and accepts only positive integers', () => {
    expect(readStudyConfig({})).toEqual({
      draftDebounceMs: 1000, draftGiveUpMs: 3000, requestTimeoutMs: 20_000, q5IdleMs: 1000, eventFlushMs: 5000, eventFlushCount: 20,
      outboxMax: 2000, challengeRetryLimit: 3, retryBackoffMs: [1000, 2000, 4000, 8000, 15000],
    });
    expect(readStudyConfig({
      VITE_STUDY_DRAFT_DEBOUNCE_MS: '1250', VITE_STUDY_OUTBOX_MAX: '1.5',
      VITE_STUDY_RETRY_BACKOFF_MS: '100, 200',
    })).toMatchObject({ draftDebounceMs: 1250, outboxMax: 2000, retryBackoffMs: [100, 200] });
  });
});
