import type { DocumentData, Firestore } from 'firebase-admin/firestore';
import { Artifact } from '@logina/contracts';
import { decodeNested, scopedGet } from '@logina/db';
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

export const SLOTS = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'] as const;

export async function loadRelease(db: Firestore, lessonId: string, releaseId: string): Promise<DocumentData> {
  return decodeNested((await db.doc(`lessons/${lessonId}/taskReleases/${releaseId}`).get()).data()!);
}

/**
 * The one-line class summary for the lesson list, from the same judging as the class results page:
 * an answer is right when its final verdict is right, a student is done when the attempt is COMPLETE.
 * Reads one assignment, five releases (once per slot), one attempts query and one tasks query per attempt.
 * Returns undefined when the assignment is not in this school, belongs to a different lesson, or no task has been submitted.
 */
export async function classResultLine(db: Firestore, schoolId: string, lessonId: string, assignmentId: string): Promise<{ studentsDone: number; answersRight: number; answersTotal: number } | undefined> {
  const assignment = await scopedGet(db.doc(`assignments/${assignmentId}`), schoolId);
  if (!assignment || assignment.lessonId !== lessonId) return undefined;
  const attempts = await db.collection('attempts').where('schoolId', '==', schoolId).where('assignmentId', '==', assignmentId).get();
  if (attempts.empty) return undefined;
  const submitted = await Promise.all(attempts.docs.map(async (doc) => (await doc.ref.collection('tasks').get()).docs.filter((t) => t.data().submittedAt)));
  if (submitted.every((tasks) => tasks.length === 0)) return undefined;

  const releaseIds = assignment.releaseIds as Record<string, string>;
  const releases = Object.fromEntries(await Promise.all(SLOTS.map(async (slot) => [slot, await loadRelease(db, lessonId, releaseIds[slot]!)] as const)));
  let answersRight = 0;
  let answersTotal = 0;
  for (const task of submitted.flat()) {
    answersTotal += 1;
    if (judgeTask(task.id, task.data(), releases[task.id]!).finalVerdict.right) answersRight += 1;
  }
  return { studentsDone: attempts.docs.filter((doc) => doc.data().status === 'COMPLETE').length, answersRight, answersTotal };
}
