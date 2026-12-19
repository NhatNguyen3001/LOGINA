import type { AnswerKey } from '@logina/contracts/study/internal';
import { describe, expect, it } from 'vitest';
import { normalise, score } from '../../src/study/scoring.js';

describe('scoring', () => {
  it('B-06.1 scoring: Q1, Q4 all-or-nothing with partsCorrect, Q5 per blank', () => {
    const q1: AnswerKey = { type: 'Q1', optionId: 'a' };
    expect(score({ type: 'Q1', optionId: 'a' }, q1)).toEqual({ correct: true, partsCorrect: 1, partsTotal: 1 });
    expect(score({ type: 'Q1', optionId: 'b' }, q1)).toEqual({ correct: false, partsCorrect: 0, partsTotal: 1 });

    const q4: AnswerKey = { type: 'Q4', placements: { s1: 'c1', s2: 'c2', s3: 'c3', s4: 'c4' } };
    expect(score({ type: 'Q4', placements: { s1: 'c1', s2: 'c2', s3: 'c3', s4: 'c4' } }, q4)).toEqual({ correct: true, partsCorrect: 4, partsTotal: 4 });
    expect(score({ type: 'Q4', placements: { s1: 'c1', s2: 'c2', s3: 'c4', s4: 'c3' } }, q4)).toEqual({ correct: false, partsCorrect: 2, partsTotal: 4 });

    const q5: AnswerKey = { type: 'Q5', blanks: [{ blankId: 'b1', accepted: ['hai', '2'] }, { blankId: 'b2', accepted: ['ba'] }] };
    expect(score({ type: 'Q5', responses: { b1: '2', b2: 'ba' } }, q5)).toEqual({ correct: true, partsCorrect: 2, partsTotal: 2 });
    expect(score({ type: 'Q5', responses: { b1: 'hai', b2: 'bốn' } }, q5)).toEqual({ correct: false, partsCorrect: 1, partsTotal: 2 });
  });

  it('B-06.1 refuses an answer of another type than the key', () => {
    expect(() => score({ type: 'Q1', optionId: 'a' }, { type: 'Q5', blanks: [{ blankId: 'b1', accepted: ['x'] }] })).toThrow();
  });

  it('B-06.2 Q5 normalisation: NFC equals NFD input, trimmed, inner spaces collapsed, case-sensitive', () => {
    const key: AnswerKey = { type: 'Q5', blanks: [{ blankId: 'b1', accepted: ['Hà  Nội'] }] };
    const right = (value: string) => score({ type: 'Q5', responses: { b1: value } }, key).correct;
    expect(right('Hà Nội'.normalize('NFD'))).toBe(true);
    expect(right('  Hà \t Nội ')).toBe(true);
    expect(right('hà nội')).toBe(false);
    expect(right('Ha Noi')).toBe(false);
    expect(right('Hà Nội.')).toBe(false);
    expect(normalise(' a   b ')).toBe('a b');
  });
});
