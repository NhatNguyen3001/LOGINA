import type { JobDTO } from '@logina/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { jobFinished, useJobPolling } from '@/lib/query';

interface Settling {
  jobId: string;
  done: boolean;
}

/**
 * The job working on a lesson. A finished job still counts as running until what it wrote has been read again:
 * the tasks on screen are from before it ended, and would look undrafted or unchecked for a moment.
 */
export function useRunningJob(lessonId: string, activeJobId: string | undefined): { job: JobDTO | undefined; running: boolean; failure: string | null } {
  const queryClient = useQueryClient();
  const job = useJobPolling(activeJobId).data;
  const [settling, setSettling] = useState<Settling | null>(null);
  /** Kept in state: reloading the lesson clears activeJobId, and the job with it. */
  const [failure, setFailure] = useState<string | null>(null);
  const finished = jobFinished(job);
  const { status, errorCode } = job ?? {};

  useEffect(() => {
    if (!finished || !activeJobId) return;
    setFailure(status === 'FAILED' || status === 'TIMED_OUT' ? (errorCode ?? '') : null);
    setSettling({ jobId: activeJobId, done: false });
    void queryClient.invalidateQueries({ queryKey: ['lesson', lessonId] }).finally(() => {
      setSettling((now) => (now?.jobId === activeJobId ? { jobId: activeJobId, done: true } : now));
    });
  }, [activeJobId, errorCode, finished, lessonId, queryClient, status]);

  const waitingForJob = Boolean(activeJobId) && !(settling?.done && settling.jobId === activeJobId);
  return { job, running: waitingForJob || settling?.done === false, failure };
}
