import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WakeNote } from '@/components/logina/WakeNote';
import { EntryPage } from '@/features/entry/EntryPage';
import { resetWake, trackWake } from '@/lib/server-wake';
import { renderWithI18n } from './utils';

vi.mock('@tanstack/react-router', async (original) => ({ ...(await original<object>()), useNavigate: () => vi.fn(), Link: ({ children }: { children: React.ReactNode }) => <a href="/">{children}</a> }));
vi.mock('@/lib/auth', () => ({ ensureSession: vi.fn(async () => {}), idToken: vi.fn(async () => 't'), renewSession: vi.fn(async () => {}) }));

const fetchMock = vi.fn<typeof fetch>();
const WAKING = 'Waking LOGINA up. This usually takes a few seconds.';
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  resetWake();
  fetchMock.mockReset().mockReturnValue(new Promise(() => {}));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  resetWake();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('the first page wakes the server quietly, and explains the wait only once a side is chosen', async () => {
  await renderWithI18n(<WakeNote />);
  vi.useFakeTimers();
  await renderWithI18n(<EntryPage />);
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/v1/health']);
  await pass(2100);
  /** Only the floating note, which the first page does not carry, has spoken so far. */
  expect(screen.getAllByText(WAKING)).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Try as student' }));
  await pass(0);
  expect(screen.getAllByText(WAKING)).toHaveLength(2);
});

it('speaks Vietnamese', async () => {
  await renderWithI18n(<WakeNote />, { lang: 'vi' });
  vi.useFakeTimers();
  void trackWake(() => new Promise(() => {}));
  await pass(2100);
  expect(screen.getByRole('status')).toHaveTextContent('Đang khởi động LOGINA');
});
