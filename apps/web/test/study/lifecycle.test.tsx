import { expect, it, vi } from 'vitest';
import { remainingFromServer } from '@/features/study/lifecycle/countdown';
import { runAction } from '@/features/study/api/actions';
import { StudyApiError } from '@/features/study/api/study-api';

it('F-08.4 countdown uses the server offset and monotonic elapsed time', () => {
  vi.spyOn(Date, 'now').mockReturnValue(-100000);
  try {
    expect(remainingFromServer('2030-01-01T00:02:00.000Z', '2030-01-01T00:00:00.000Z', 14_000)).toBe(106_000);
    expect(remainingFromServer('2030-01-01T00:02:00.000Z', '2030-01-01T00:00:00.000Z', 130_000)).toBe(0);
  } finally { vi.restoreAllMocks(); }
});

it('F-08.6 an offline action resumes with the original key', async () => {
  const perform = vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue('done');
  const onRetry = vi.fn();
  await expect(runAction(perform, { backoffMs: [1], newKey: () => 'same-key', sleep: async () => {}, onRetry })).resolves.toBe('done');
  expect(perform.mock.calls).toEqual([['same-key'], ['same-key']]);
  expect(onRetry).toHaveBeenCalledOnce();
});

it('F-08.7 a second 401 raises identity loss after exactly one renewal', async () => {
  const call = vi.fn().mockRejectedValue(new StudyApiError(401, { code: 'UNAUTHENTICATED', message: '', retryable: true }));
  const renewToken = vi.fn(async () => {});
  await expect(runAction(call, { backoffMs: [1], renewToken })).rejects.toMatchObject({ name: 'StudyIdentityLost' });
  expect(renewToken).toHaveBeenCalledOnce();
  expect(call.mock.calls[0]).toEqual(call.mock.calls[1]);
});
