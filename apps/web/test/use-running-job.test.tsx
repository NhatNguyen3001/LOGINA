import type { JobDTO } from '@logina/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useRunningJob } from '@/features/tasks/use-running-job';
import * as api from '@/lib/api';

vi.mock('@/lib/auth', () => ({ ensureSession: vi.fn(async () => {}), idToken: vi.fn(async () => 't'), renewSession: vi.fn(async () => {}) }));
vi.mock('@/lib/api', async (original) => ({ ...(await original<object>()), getJob: vi.fn() }));

const job = (status: JobDTO['status']): JobDTO => ({ id: 'j', type: 'RERUN', status, steps: [] });

const follow = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const reload = vi.spyOn(client, 'invalidateQueries');
  const hook = renderHook(({ active }: { active: string | undefined }) => useRunningJob('l1', active), {
    initialProps: { active: 'j' } as { active: string | undefined },
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  return { ...hook, reload };
};

beforeEach(() => void vi.mocked(api.getJob).mockReset());

describe('useRunningJob', () => {
  it('a job that ends between two reads is still seen to the end, and the lesson is read again', async () => {
    vi.mocked(api.getJob).mockResolvedValueOnce(job('RUNNING')).mockResolvedValue(job('DONE'));
    const { result, rerender, reload } = follow();
    await waitFor(() => expect(result.current.job?.status).toBe('RUNNING'));
    rerender({ active: undefined });
    expect(result.current.running).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.running).toBe(false), { timeout: 4000 });
    expect(reload).toHaveBeenCalledExactlyOnceWith({ queryKey: ['lesson', 'l1'] });
  });

  it('a job that failed between two reads still says why', async () => {
    vi.mocked(api.getJob).mockResolvedValueOnce(job('RUNNING')).mockResolvedValue({ ...job('FAILED'), errorCode: 'AI_FAILED' });
    const { result, rerender } = follow();
    await waitFor(() => expect(result.current.job?.status).toBe('RUNNING'));
    rerender({ active: undefined });
    await waitFor(() => expect(result.current.failure).toBe('AI_FAILED'), { timeout: 4000 });
    expect(result.current.running).toBe(false);
  });

  it('a job that a reset removed does not keep the page waiting', async () => {
    vi.mocked(api.getJob).mockRejectedValue(Object.assign(new Error('gone'), { status: 404 }));
    const { result, rerender } = follow();
    await waitFor(() => expect(api.getJob).toHaveBeenCalled());
    rerender({ active: undefined });
    await waitFor(() => expect(result.current.running).toBe(false));
  });
});
