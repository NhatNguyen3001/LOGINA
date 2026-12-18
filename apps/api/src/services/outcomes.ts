import type { DocumentData } from 'firebase-admin/firestore';
import { Artifact } from '@logina/contracts';
import { judgeArtifact, outcomeOf, type Outcome, type Verdict } from '@logina/domain';
import { q1Labels, toAuthoring } from './runtime.js';

export interface Judged {
  outcome: Outcome;
  initialVerdict: Verdict;
  finalVerdict: Verdict;
}

const NO_LABELS = { answers: {}, evidence: {}, pairs: {} };

/** `task` is a stored, submitted task document; `release` is already decoded. */
export function judgeTask(slot: string, task: DocumentData, release: DocumentData): Judged {
  const labels = slot === 'Q1' ? q1Labels(release) : NO_LABELS;
  const judge = (stored: unknown) => judgeArtifact(toAuthoring(Artifact.parse(stored), release), labels, release.serverBody);
  const initialVerdict = judge(task.initialArtifact);
  const finalVerdict = judge(task.finalArtifact);
  return { outcome: outcomeOf(initialVerdict, finalVerdict), initialVerdict, finalVerdict };
}

/** 1-based position of each attempt, ordered by start time and then by id. */
export function displayNumbers(attempts: { id: string; startedAt?: { toMillis(): number } }[]): Map<string, number> {
  const ordered = [...attempts].sort((x, y) => (x.startedAt?.toMillis() ?? 0) - (y.startedAt?.toMillis() ?? 0) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return new Map(ordered.map((attempt, index) => [attempt.id, index + 1]));
}

export interface WrongAnswer {
  attemptId: string;
  slot: string;
  verdict: { reasonKey: string; reasonParams?: Record<string, string> };
}

/**
 * Group answers that ended wrong by slot and reason: biggest group first, then slot, then reason key.
 * No reason sentence prints its params, so params do not split a group; the group keeps its first member's.
 */
export function mistakeGroups(wrong: WrongAnswer[]) {
  const groups = new Map<string, { slot: string; reasonKey: string; reasonParams?: Record<string, string>; attemptIds: string[] }>();
  for (const { attemptId, slot, verdict } of wrong) {
    const key = `${slot}|${verdict.reasonKey}`;
    const group = groups.get(key) ?? { slot, reasonKey: verdict.reasonKey, ...(verdict.reasonParams ? { reasonParams: verdict.reasonParams } : {}), attemptIds: [] };
    group.attemptIds.push(attemptId);
    groups.set(key, group);
  }
  return [...groups.values()].sort(
    (x, y) => y.attemptIds.length - x.attemptIds.length || (x.slot < y.slot ? -1 : x.slot > y.slot ? 1 : 0) || (x.reasonKey < y.reasonKey ? -1 : x.reasonKey > y.reasonKey ? 1 : 0),
  );
}
