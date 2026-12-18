import type { Artifact } from '@logina/contracts';
import { buildLockFacts, type ServerBody } from './facts.js';
import { relationBucket } from './research.js';
import type { Q1Labels } from './selector.js';

export type Outcome = 'RIGHT_RIGHT' | 'WRONG_RIGHT' | 'RIGHT_WRONG' | 'WRONG_WRONG';
export interface Verdict {
  right: boolean;
  reasonKey: string;
  reasonParams?: Record<string, string>;
}

/** How many answers must have ended wrong before a follow-up is suggested. */
export const FOLLOW_UP_MIN_WRONG = 2;

const CORRECT_ANSWER = 'SUPPORTED_CORRECT';

const right = (reasonKey: string): Verdict => ({ right: true, reasonKey });
const wrong = (reasonKey: string, reasonParams?: Record<string, string>): Verdict =>
  reasonParams ? { right: false, reasonKey, reasonParams } : { right: false, reasonKey };

/**
 * Q1 artifacts are expected in authoring IDs, as in `lockTask`. Only Q2 and Q3 judge right when their
 * rule is missing; the Q4 and Q5 rules (`slotFits`, `keywordPartitions`) are required by the worker schema.
 */
export function judgeArtifact(artifact: Artifact, labels: Q1Labels, body: ServerBody = {}): Verdict {
  switch (artifact.slot) {
    case 'Q1': {
      if (labels.answers[artifact.answerId] !== CORRECT_ANSWER) return wrong('q1.wrongStatement');
      const bucket = relationBucket(labels.pairs[`${artifact.answerId}__${artifact.evidenceId}`] ?? '');
      return bucket === 'full' ? right('q1.full') : wrong(`q1.${bucket}`);
    }
    case 'Q2': {
      if (!body.acceptedOrders) return right('q2.ok');
      const topTwo = artifact.orderedCardIds.slice(0, 2);
      const accepted = body.acceptedOrders.some((order) => Array.isArray(order) && topTwo.length === 2 && order.slice(0, 2).every((id, i) => id === topTwo[i]));
      return accepted ? right('q2.ok') : wrong('q2.order');
    }
    case 'Q3':
      if (!body.supportedReasons) return right('q3.ok');
      return body.supportedReasons.includes(artifact.reasonId) ? right('q3.ok') : wrong('q3.reason');
    case 'Q4': {
      const slotId = buildLockFacts(artifact, labels, body)['q4.misfitSlotId'];
      return slotId === undefined || slotId === 'none' ? right('q4.ok') : wrong('q4.misfit', { slotId });
    }
    case 'Q5': {
      const starterId = buildLockFacts(artifact, labels, body)['q5.openStarterId'];
      return starterId === undefined || starterId === 'none' ? right('q5.ok') : wrong('q5.open', { starterId });
    }
  }
}

export function outcomeOf(initial: Verdict, final: Verdict): Outcome {
  if (initial.right) return final.right ? 'RIGHT_RIGHT' : 'RIGHT_WRONG';
  return final.right ? 'WRONG_RIGHT' : 'WRONG_WRONG';
}

export const endedWrong = (outcome: Outcome): boolean => outcome === 'RIGHT_WRONG' || outcome === 'WRONG_WRONG';

export type ConfidenceFlag = 'CONFIDENT_NEEDS_HELP' | 'UNSURE_DOING_WELL';

/** An average final confidence at or above this, with enough wrong answers, is "sure but needs help". */
export const FLAG_CONFIDENT_MIN = 7;
/** How many answers must have ended wrong for "sure but needs help". Kept apart from the follow-up count. */
export const FLAG_CONFIDENT_MIN_WRONG = 2;
/** An average final confidence at or below this, with enough right answers, is "unsure but doing well". */
export const FLAG_UNSURE_MAX = 4;
/** How many answers must have ended right for "unsure but doing well". */
export const FLAG_UNSURE_MIN_RIGHT = 4;

/** Needs all five tasks finished; otherwise there is nothing to flag. */
export function confidenceFlag(outcomes: Outcome[], finalConfidences: number[]): ConfidenceFlag | undefined {
  if (outcomes.length < 5 || finalConfidences.length === 0) return undefined;
  const average = finalConfidences.reduce((sum, c) => sum + c, 0) / finalConfidences.length;
  const wrongCount = outcomes.filter(endedWrong).length;
  if (average >= FLAG_CONFIDENT_MIN && wrongCount >= FLAG_CONFIDENT_MIN_WRONG) return 'CONFIDENT_NEEDS_HELP';
  if (average <= FLAG_UNSURE_MAX && outcomes.length - wrongCount >= FLAG_UNSURE_MIN_RIGHT) return 'UNSURE_DOING_WELL';
  return undefined;
}
