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
 * A short job can end between two reads, and the lesson then no longer points at it, so the last one is followed to its end.
 */
export function useRunningJob(lessonId: string, activeJobId: string | undefined): { job: JobDTO | undefined; running: boolean; failure: string | null } {
  const queryClient = useQueryClient();
  const [lastJobId, setLastJobId] = useState(activeJobId);
  if (activeJobId && activeJobId !== lastJobId) setLastJobId(activeJobId);
  const jobId = activeJobId ?? lastJobId;
  const { data: job, error } = useJobPolling(jobId);
  const [settling, setSettling] = useState<Settling | null>(null);
  /** Kept in state: reloading the lesson clears activeJobId, and the job with it. */
  const [failure, setFailure] = useState<string | null>(null);
  const finished = jobFinished(job);
  const { status, errorCode } = job ?? {};

  useEffect(() => {
    if (!finished || !jobId) return;
    setFailure(status === 'FAILED' || status === 'TIMED_OUT' ? (errorCode ?? '') : null);
    setSettling({ jobId, done: false });
    void queryClient.invalidateQueries({ queryKey: ['lesson', lessonId] }).finally(() => {
      setSettling((now) => (now?.jobId === jobId ? { jobId, done: true } : now));
    });
  }, [errorCode, finished, jobId, lessonId, queryClient, status]);

  /** A reset removed it: nothing more will come. */
  const gone = !activeJobId && (error as { status?: number } | null)?.status === 404;
  const waitingForJob = Boolean(jobId) && !gone && !(settling?.done && settling.jobId === jobId);
  const running = waitingForJob || settling?.done === false;
  return { job: running ? job : undefined, running, failure };
}
