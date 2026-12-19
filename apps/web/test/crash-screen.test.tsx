import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithI18n } from './utils';

vi.mock('@/lib/auth', () => ({ ensureSession: vi.fn(async () => {}), idToken: vi.fn(async () => 't'), renewSession: vi.fn(async () => {}) }));
vi.mock('@/lib/app-version', async (original) => ({ ...(await original<object>()), reloadApp: vi.fn() }));

const { CrashScreen, NotFoundScreen } = await import('@/components/logina/CrashScreen');
const { reloadApp } = await import('@/lib/app-version');

describe('browser translation', () => {
  it('the page tells browsers not to translate it, because LOGINA has its own language switch', () => {
    const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
    expect(html).toMatch(/<html[^>]*\btranslate="no"/);
    expect(html).toContain('<meta name="google" content="notranslate" />');
  });
});

describe('crash screen', () => {
  const crash = new Error("Failed to execute 'removeChild' on 'Node'");

  it('says what happened in plain words, never the raw error, and offers Reload', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderWithI18n(<CrashScreen error={crash} />);
    expect(screen.getByRole('heading', { name: 'Something went wrong on this page' })).toBeInTheDocument();
    expect(screen.getByText(/Your saved work is safe/)).toBeInTheDocument();
    expect(screen.queryByText(/removeChild/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reloadApp).toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Go to the start page' })).toHaveAttribute('href', '/');
    expect(log).toHaveBeenCalledWith(crash);
    log.mockRestore();
  });

  it('speaks the chosen language', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderWithI18n(<CrashScreen error={crash} />, { lang: 'vi' });
    expect(screen.getByRole('heading', { name: 'Trang này gặp lỗi' })).toBeInTheDocument();
    log.mockRestore();
  });

  /** Loading the router loads every screen, which takes longer than the usual limit when the whole suite runs at once. */
  it('every screen uses it when something crashes', async () => {
    const { router } = await import('@/router');
    expect(router.options.defaultErrorComponent).toBe(CrashScreen);
  }, 30_000);
});

describe('an address that does not exist', () => {
  it('says so in plain words and leads back to the start page', async () => {
    await renderWithI18n(<NotFoundScreen />);
    expect(screen.getByRole('heading', { name: 'This page does not exist' })).toBeInTheDocument();
    expect(screen.queryByText('Not Found')).toBeNull();
    expect(screen.getByRole('link', { name: 'Go to the start page' })).toHaveAttribute('href', '/');
  });

  it('speaks the chosen language', async () => {
    await renderWithI18n(<NotFoundScreen />, { lang: 'vi' });
    expect(screen.getByRole('heading', { name: 'Không tìm thấy trang này' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Về trang đầu' })).toBeInTheDocument();
  });

  it('every unknown address uses it', async () => {
    const { router } = await import('@/router');
    expect(NotFoundScreen).toBeTypeOf('function');
    expect(router.options.defaultNotFoundComponent).toBe(NotFoundScreen);
    expect(router.routeTree.options.notFoundComponent).toBe(NotFoundScreen);
  });
});
