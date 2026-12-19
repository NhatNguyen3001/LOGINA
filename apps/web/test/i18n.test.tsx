import { QueryClientProvider } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useTranslation } from 'react-i18next';
import { afterEach, describe, expect, it, vi as vitest } from 'vitest';
import { LangSwitch } from '@/components/logina/LangSwitch';
import i18n, { applySessionLocale, errorKey, initialLanguage, setUserLocaleSaver, takePendingChoice } from '@/i18n';
import * as api from '@/lib/api';
import { queryClient } from '@/lib/query';
import { useSessionLocale } from '@/lib/use-session-locale';
import en from '@/locales/en.json';
import vi from '@/locales/vi.json';
import { renderWithI18n } from './utils';

vitest.mock('@/lib/api', async (original) => ({ ...(await original<object>()), getMe: vitest.fn(), updateMe: vitest.fn() }));
vitest.mock('@/lib/auth', () => ({ ensureSession: vitest.fn(async () => {}), idToken: vitest.fn(async () => 't'), renewSession: vitest.fn(async () => {}) }));

function SessionPage() {
  useSessionLocale();
  return <LangSwitch />;
}

const REFUSALS = ['FILE_TYPE', 'FILE_TOO_LARGE', 'TOO_MANY_PAGES', 'DAILY_LIMIT', 'UNREADABLE', 'UNSUPPORTED_LANGUAGE', 'TOO_LITTLE_CONTENT'];

const keysOf = (tree: object, prefix = ''): string[] =>
  Object.entries(tree).flatMap(([key, value]) => (typeof value === 'string' ? [`${prefix}${key}`] : keysOf(value as object, `${prefix}${key}.`)));

function Label() {
  const { t } = useTranslation();
  return <p>{t('teacher.check.material')}</p>;
}

afterEach(() => {
  setUserLocaleSaver(null);
  takePendingChoice();
});

describe('language', () => {
  it('renderWithI18n renders English by default and Vietnamese with lang vi', async () => {
    const { unmount } = await renderWithI18n(<Label />);
    expect(screen.getByText('Your material')).toBeInTheDocument();
    unmount();
    await renderWithI18n(<Label />, { lang: 'vi' });
    expect(screen.getByText('Học liệu của thầy/cô')).toBeInTheDocument();
  });

  it('defaults to English and reads ?lang=vi before the session is ready', () => {
    expect(initialLanguage('')).toBe('en');
    expect(initialLanguage('?lang=vi')).toBe('vi');
    expect(initialLanguage('?lang=fr')).toBe('en');
  });

  it('the session language wins, and html lang follows it', async () => {
    await renderWithI18n(<Label />);
    await applySessionLocale('vi');
    expect(await screen.findByText('Học liệu của thầy/cô')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('vi');
  });

  it('switching with a session saves uiLocale', async () => {
    const saver = vitest.fn(async () => {});
    setUserLocaleSaver(saver);
    await renderWithI18n(<LangSwitch />);
    await userEvent.click(screen.getByRole('button', { name: 'Tiếng Việt' }));
    expect(saver).toHaveBeenCalledWith('vi');
    expect(screen.getByRole('button', { name: 'Tiếng Việt' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('switching waits for the new content, then changes every word at once', async () => {
    let finish = () => {};
    setUserLocaleSaver(() => new Promise<void>((resolve) => { finish = resolve; }));
    await renderWithI18n(<><LangSwitch /><Label /></>);
    await userEvent.click(screen.getByRole('button', { name: 'Tiếng Việt' }));
    const picked = screen.getByRole('button', { name: 'Tiếng Việt' });
    expect(picked).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Your material')).toBeInTheDocument();
    expect(document.documentElement.dataset.switching).toBe('vi');
    await act(async () => finish());
    expect(await screen.findByText('Học liệu của thầy/cô')).toBeInTheDocument();
    expect(picked).not.toHaveAttribute('aria-busy', 'true');
    expect(document.documentElement.dataset.switching).toBeUndefined();
  });

  it('a failed save keeps the current language and says so', async () => {
    setUserLocaleSaver(async () => { throw new Error('offline'); });
    await renderWithI18n(<><LangSwitch /><Label /></>);
    await userEvent.click(screen.getByRole('button', { name: 'Tiếng Việt' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The language could not be changed. Try again.');
    expect(screen.getByText('Your material')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.dataset.switching).toBeUndefined();
  });

  it('the chosen language keeps keyboard focus while it loads', async () => {
    let finish = () => {};
    setUserLocaleSaver(() => new Promise<void>((resolve) => { finish = resolve; }));
    await renderWithI18n(<LangSwitch />);
    const picked = screen.getByRole('button', { name: 'Tiếng Việt' });
    picked.focus();
    await userEvent.keyboard('{Enter}');
    expect(picked).toHaveFocus();
    expect(picked).not.toBeDisabled();
    expect(picked).toHaveAttribute('aria-disabled', 'true');
    await act(async () => finish());
  });

  it('switching without a session updates ?lang=', async () => {
    await renderWithI18n(<LangSwitch />);
    await userEvent.click(screen.getByRole('button', { name: 'Tiếng Việt' }));
    expect(window.location.search).toBe('?lang=vi');
    window.history.replaceState(null, '', '/');
  });
});

describe('a language chosen while the page loads', () => {
  it('wins over the stored one once the session is ready, and is saved', async () => {
    let session: (value: unknown) => void = () => {};
    vitest.mocked(api.getMe).mockReturnValue(new Promise((resolve) => { session = resolve; }) as never);
    vitest.mocked(api.updateMe).mockResolvedValue({ uiLocale: 'vi' } as never);
    queryClient.clear();
    await renderWithI18n(<QueryClientProvider client={queryClient}><SessionPage /></QueryClientProvider>);
    await userEvent.click(screen.getByRole('button', { name: 'Tiếng Việt' }));
    expect(i18n.language).toBe('vi');
    await act(async () => session({ uiLocale: 'en' }));
    await waitFor(() => expect(api.updateMe).toHaveBeenCalledWith({ uiLocale: 'vi' }));
    await waitFor(() => expect(document.documentElement.dataset.switching).toBeUndefined());
    expect(i18n.language).toBe('vi');
    window.history.replaceState(null, '', '/');
  });

  it('with no choice made, the stored language still applies', async () => {
    vitest.mocked(api.getMe).mockResolvedValue({ uiLocale: 'vi' } as never);
    vitest.mocked(api.updateMe).mockClear();
    queryClient.clear();
    await renderWithI18n(<QueryClientProvider client={queryClient}><SessionPage /></QueryClientProvider>);
    await waitFor(() => expect(i18n.language).toBe('vi'));
    expect(api.updateMe).not.toHaveBeenCalled();
  });
});

describe('locale files', () => {
  it('en.json and vi.json have the same keys', () => {
    expect(keysOf(vi).sort()).toEqual(keysOf(en).sort());
  });

  it('counts read right for one and for many', () => {
    const t = i18n.getFixedT('en');
    expect(t('teacher.tasks.state.fix', { count: 1 })).toBe('1 thing to fix');
    expect(t('teacher.tasks.state.fix', { count: 2 })).toBe('2 things to fix');
    expect(t('teacher.check.facts', { count: 1 })).toBe('The 1 fact LOGINA will build tasks from');
    expect(t('teacher.check.facts', { count: 2 })).toBe('The 2 facts LOGINA will build tasks from');
    expect(t('teacher.check.lede', { count: 1 })).toMatch(/^LOGINA found 1 point that/);
    expect(t('teacher.check.left', { count: 1 })).toBe('1 point still needs your decision.');
    expect(t('teacher.check.left', { count: 3 })).toBe('3 points still need your decision.');
    expect(i18n.getFixedT('vi')('teacher.tasks.state.fix', { count: 1 })).toBe('1 điểm cần sửa');
  });

  it('no string in either locale contains an em-dash', () => {
    expect(JSON.stringify(en) + JSON.stringify(vi)).not.toContain(String.fromCharCode(0x2014));
  });

  it('API error codes map to messages in both languages', () => {
    const messages = keysOf(en.errors);
    for (const code of [...REFUSALS, 'VERSION_CONFLICT', 'BLOCKERS_REMAIN']) {
      expect(messages).toContain(code);
      expect(errorKey(code)).toBe(`errors.${code}`);
    }
    expect(errorKey('LIVE_DISABLED')).toBe('errors.generic');
    expect(errorKey('anything else')).toBe('errors.generic');
  });
});
