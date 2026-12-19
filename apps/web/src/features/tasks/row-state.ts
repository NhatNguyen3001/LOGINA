import type { TaskApprovalDTO, TasksOverviewDTO } from '@logina/contracts';

export type SlotRow = TasksOverviewDTO['slots'][number];
export type ApprovalTask = TaskApprovalDTO['tasks'][number];
export type Finding = ApprovalTask['decisionsNeeded'][number];

/**
 * What one task needs from the teacher, in the order the page cares about:
 * approved, waiting for a choice, could not finish, being worked on, must be fixed, worth a look,
 * looked at and kept, or checked with no problems.
 */
export type RowState = 'approved' | 'choice' | 'failed' | 'working' | 'fix' | 'look' | 'kept' | 'ready';

/** A check can raise one warning under several codes; the teacher decides it once. */
export function groupFindings(findings: Finding[]): Finding[][] {
  const groups = new Map<string, Finding[]>();
  for (const finding of findings) {
    const key = `${finding.gateId}|${finding.explanationForTeacher}`;
    groups.set(key, [...(groups.get(key) ?? []), finding]);
  }
  return [...groups.values()];
}

/** What can be kept as it is, one entry per decision. */
export const toLookAt = (task: ApprovalTask): Finding[][] => groupFindings(task.decisionsNeeded.filter((finding) => finding.overridable));

export interface Problem {
  gateId: string;
  explanationForTeacher: string;
}

/** What has to change before the task can be approved. A warning that may not be kept counts as one. */
export function toFix(task: ApprovalTask, uploaded: boolean): Problem[] {
  const gates: Problem[] = task.gatesSummary.gates.filter((gate) => gate.status === 'BLOCKER');
  const firm: Problem[] = groupFindings(task.decisionsNeeded.filter((finding) => !finding.overridable)).map((group) => group[0]!);
  const words: Problem[] = uploaded && task.translation?.status === 'BLOCKED'
    ? task.translation.findings.filter((finding) => finding.status === 'BLOCKER').map(({ explanationForTeacher }) => ({ gateId: 'TRANSLATION', explanationForTeacher }))
    : [];
  return [...gates, ...firm, ...words];
}

const UNFINISHED: ApprovalTask['status'][] = ['GENERATING', 'VALIDATING', 'STALE'];

export function rowState(row: SlotRow, task: ApprovalTask | undefined, { running, uploaded }: { running: boolean; uploaded: boolean }): RowState {
  if (task?.approvedAt) return 'approved';
  if (row.progress === 'FAILED') return 'failed';
  if (!row.draftStatus) return running ? 'working' : 'choice';
  if ((running && row.progress !== 'READY') || !task || UNFINISHED.includes(task.status)) return 'working';
  if (task.status === 'FAILED') return 'failed';
  if (uploaded) {
    const { translation } = task;
    if (!translation || translation.status === 'FAILED' || translation.stuck) return 'failed';
    if (translation.status === 'WORKING') return 'working';
    if (translation.status === 'BLOCKED') return 'fix';
  }
  if (task.status === 'BLOCKED' || toFix(task, uploaded).length > 0) return 'fix';
  if (toLookAt(task).length > 0) return 'look';
  return task.acceptedWarning ? 'kept' : 'ready';
}
