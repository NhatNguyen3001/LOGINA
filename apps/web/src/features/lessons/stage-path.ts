import type { LessonDTO } from '@logina/contracts';

type StageInfo = Pick<LessonDTO, 'id' | 'stage'> & { latestAssignmentId?: string | undefined; activeJobId?: string | undefined };

/** The stored stages keep their names; the teacher sees three steps. */
export function stagePath({ id, stage, latestAssignmentId, activeJobId }: StageInfo): string {
  const base = `/t/lessons/${id}`;
  if (stage === 'CREATE' || (stage === 'CLARIFY' && activeJobId)) return `${base}/analyze`;
  if (stage === 'CLARIFY' || stage === 'SOURCE_REVIEW') return `${base}/check`;
  if (stage === 'ASSIGNED' && latestAssignmentId) return `/t/assignments/${latestAssignmentId}`;
  return `${base}/tasks`;
}
