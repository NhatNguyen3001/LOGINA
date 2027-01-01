import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { resetWake, trackWake, useWake } from '@/features/study/api/server-wake';

const reply = (status = 200) => new Response('{}', { status });
/** A request that stays open until the test answers it. Any left open are answered afterwards, so none leaks into the next test. */
const open: ((response: Response) => void)[] = [];
const held = () => {
  let answer!: (response: Response) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<Response>((resolve, reject) => { answer = resolve; fail = reject; });
  open.push(answer);
  return { send: () => promise, answer, fail };
};
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => { vi.useFakeTimers(); resetWake(); });
afterEach(async () => {
  open.splice(0).forEach((answer) => answer(reply()));
  await vi.advanceTimersByTimeAsync(0);
  resetWake();
  vi.useRealTimers();
});

describe('server wake-up', () => {
  it('says nothing for a quick reply, then explains a long wait and a longer one', async () => {
    const { result } = renderHook(useWake);
    const request = held();
    const done = trackWake(request.send);
    await pass(1900);
    expect(result.current).toBe('idle');
    await pass(200);
    expect(result.current).toBe('waking');
    await pass(13_000);
    expect(result.current).toBe('slow');
    await act(async () => { request.answer(reply()); await done; });
    expect(result.current).toBe('idle');
  });

  it('stays quiet for slow work on a server that answered recently, and speaks again after a long break', async () => {
    const { result } = renderHook(useWake);
    await trackWake(async () => reply());
    const slow = held();
    const done = trackWake(slow.send);
    await pass(5000);
    expect(result.current).toBe('idle');
    await act(async () => { slow.answer(reply()); await done; });
    await pass(11 * 60 * 1000);
    void trackWake(held().send);
    await pass(2100);
    expect(result.current).toBe('waking');
  });

  it('clears when the request fails, and passes the failure on', async () => {
    const { result } = renderHook(useWake);
    const request = held();
    const done = trackWake(request.send);
    const failed = expect(done).rejects.toThrow('offline');
    await pass(3000);
    expect(result.current).toBe('waking');
    await act(async () => { request.fail(new Error('offline')); await failed; });
    expect(result.current).toBe('idle');
  });

  it('a server error does not count as awake', async () => {
    const { result } = renderHook(useWake);
    await trackWake(async () => reply(503));
    void trackWake(held().send);
    await pass(2100);
    expect(result.current).toBe('waking');
  });
});
