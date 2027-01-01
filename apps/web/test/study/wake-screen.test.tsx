import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { resetWake, trackWake } from '@/features/study/api/server-wake';
import { SystemScreen } from '@/features/study/screens/system';
import '@/features/study/i18n';

afterEach(() => { resetWake(); vi.useRealTimers(); });

it('the loading screen explains a wait on a sleeping server', async () => {
  vi.useFakeTimers();
  render(<SystemScreen state="loading" />);
  expect(screen.queryByText(/Đang khởi động hệ thống/)).toBeNull();
  void trackWake(() => new Promise(() => {}));
  await act(() => vi.advanceTimersByTimeAsync(2100));
  expect(screen.getByText(/Đang khởi động hệ thống/)).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(13_000));
  expect(screen.getByText(/Hệ thống vẫn đang thử/)).toBeInTheDocument();
});
