import type { Draft } from '@logina/contracts/study';
import type { QuestionContent } from '@logina/contracts/study/internal';

const blanksOf = (question: QuestionContent): string[] => (question.segments ?? []).flatMap((s) => (s.type === 'BLANK' ? [s.id] : []));

/** Nothing chosen yet: every slot and blank is present. */
export function emptyDraft(question: QuestionContent): Draft {
  if (question.type === 'Q1') return { answer: { type: 'Q1', optionId: null }, confidence: null };
  if (question.type === 'Q4') {
    return { answer: { type: 'Q4', placements: Object.fromEntries((question.slots ?? []).map((s) => [s.id, null])) }, confidence: null };
  }
  return { answer: { type: 'Q5', responses: Object.fromEntries(blanksOf(question).map((id) => [id, ''])) }, confidence: null };
}

/** An unfinished answer to this question: its own type and IDs, nothing it could never show again. */
export function draftFits(question: QuestionContent, { answer, confidence }: Draft, rules: { confidenceLevels: readonly number[]; q5MaxChars: number }): boolean {
  if (answer.type !== question.type) return false;
  if (confidence !== null && !rules.confidenceLevels.includes(confidence)) return false;
  if (answer.type === 'Q1') return answer.optionId === null || (question.options ?? []).some((o) => o.id === answer.optionId);
  if (answer.type === 'Q4') {
    const slots = new Set((question.slots ?? []).map((s) => s.id));
    const cards = new Set((question.cards ?? []).map((c) => c.id));
    const placed = Object.values(answer.placements).filter((card): card is string => card !== null);
    return (
      Object.keys(answer.placements).every((slot) => slots.has(slot)) &&
      placed.every((card) => cards.has(card)) &&
      new Set(placed).size === placed.length
    );
  }
  const blanks = new Set(blanksOf(question));
  return Object.entries(answer.responses).every(([id, text]) => blanks.has(id) && text.length <= rules.q5MaxChars);
}
