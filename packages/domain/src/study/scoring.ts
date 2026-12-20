import type { Answer } from '@logina/contracts/study';
import type { AnswerKey } from '@logina/contracts/study/internal';

/** Case, diacritics and punctuation are kept (D-05). */
export const normalise = (text: string): string => text.normalize('NFC').trim().replace(/\s+/gu, ' ');

export interface Score {
  correct: boolean;
  partsCorrect: number;
  partsTotal: number;
}

const scored = (partsCorrect: number, partsTotal: number): Score => ({ correct: partsCorrect === partsTotal, partsCorrect, partsTotal });

export function score(answer: Answer, key: AnswerKey): Score {
  if (answer.type === 'Q1' && key.type === 'Q1') return scored(answer.optionId === key.optionId ? 1 : 0, 1);
  if (answer.type === 'Q4' && key.type === 'Q4') {
    const slots = Object.keys(key.placements);
    return scored(slots.filter((slot) => answer.placements[slot] === key.placements[slot]).length, slots.length);
  }
  if (answer.type === 'Q5' && key.type === 'Q5') {
    const right = key.blanks.filter(({ blankId, accepted }) => {
      const value = answer.responses[blankId];
      return value !== undefined && accepted.map(normalise).includes(normalise(value));
    });
    return scored(right.length, key.blanks.length);
  }
  throw new Error(`A ${answer.type} answer cannot be scored against a ${key.type} key`);
}
