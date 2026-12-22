import type { Answer } from '@logina/contracts/study';
import type { QuestionContent } from '@logina/contracts/study/internal';
import { draftFits } from './drafts.js';
import { normalise } from './scoring.js';

/** Why a committed answer is refused, or null. A commit is a fitting draft with nothing left empty. */
export function answerProblem(
  question: QuestionContent,
  answer: Answer,
  confidence: number,
  rules: { confidenceLevels: readonly number[]; q5MaxChars: number },
): string | null {
  if (!draftFits(question, { answer, confidence }, rules)) return 'The answer does not fit the question.';
  if (answer.type === 'Q4' && Object.keys(answer.placements).length !== question.slots!.length) return 'Every slot needs a card.';
  if (answer.type === 'Q5') {
    const blanks = question.segments!.flatMap((s) => (s.type === 'BLANK' ? [s.id] : []));
    if (blanks.some((id) => normalise(answer.responses[id] ?? '') === '')) return 'Every blank needs an answer.';
  }
  return null;
}
