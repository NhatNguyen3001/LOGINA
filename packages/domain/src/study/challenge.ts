import type { Answer } from '@logina/contracts/study';
import type { ChallengeContent, Condition, QuestionContent, QuestionType } from '@logina/contracts/study/internal';
import type { Score } from './scoring.js';

export type ChallengeChoice = { kind: 'NONE' } | { kind: 'UNAVAILABLE' } | { kind: 'ASSIGN'; challenge: ChallengeContent };

/** T5: the one variant of the reserved condition that fits the locked answer. Never the other condition. */
export function chooseChallenge(
  question: QuestionContent,
  reservation: Condition,
  initial: { answer: Answer; score: Score },
  challenges: readonly ChallengeContent[],
  unchallengedTypes: readonly QuestionType[],
): ChallengeChoice {
  if (reservation === 'NONE' || unchallengedTypes.includes(question.type)) return { kind: 'NONE' };
  const matches = challenges.filter(({ questionId, condition, appliesTo }) => {
    if (questionId !== question.questionId || condition !== reservation) return false;
    if (question.challengeEligibility === 'ANY') return appliesTo.kind === 'ANY';
    if (question.challengeEligibility === 'BY_OPTION') {
      return appliesTo.kind === 'OPTION' && initial.answer.type === 'Q1' && appliesTo.optionId === initial.answer.optionId;
    }
    return appliesTo.kind === 'CORRECTNESS' && appliesTo.correct === initial.score.correct;
  });
  return matches.length === 1 ? { kind: 'ASSIGN', challenge: matches[0]! } : { kind: 'UNAVAILABLE' };
}
