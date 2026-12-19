import { readFileSync } from 'node:fs';
import type { Answer } from '@logina/contracts/study';
import { StudyBundle, type QuestionContent } from '@logina/contracts/study/internal';
import { describe, expect, it } from 'vitest';
import { answerProblem } from '../../src/study/answers.js';

const bundle = StudyBundle.parse(
  JSON.parse(readFileSync(new URL('../../../../tools/study/fixtures/study.synthetic.json', import.meta.url), 'utf8')),
);
const of = (type: string) => bundle.questions.find((q) => q.type === type)!;
const rules = { confidenceLevels: [1, 2, 3, 4], q5MaxChars: 5 };
const ok = (question: QuestionContent, answer: Answer, confidence = 2) => answerProblem(question, answer, confidence, rules) === null;

const q1 = of('Q1');
const q4 = of('Q4');
const q5 = of('Q5');
const slots = q4.slots!.map((s) => s.id);
const cards = q4.cards!.map((c) => c.id);
const blanks = q5.segments!.flatMap((s) => (s.type === 'BLANK' ? [s.id] : []));
const placed = Object.fromEntries(slots.map((slot, i) => [slot, cards[i]!]));
const filled = Object.fromEntries(blanks.map((id) => [id, 'x']));

describe('committed answers', () => {
  it('B-06.8 accepts a complete answer of each type', () => {
    expect(ok(q1, { type: 'Q1', optionId: q1.options![0]!.id })).toBe(true);
    expect(ok(q4, { type: 'Q4', placements: placed }, 4)).toBe(true);
    expect(ok(q5, { type: 'Q5', responses: filled }, 1)).toBe(true);
  });

  it('B-06.8 refuses unknown options, repeated cards, missing blanks and an unknown confidence', () => {
    expect(ok(q1, { type: 'Q1', optionId: 'nope' })).toBe(false);
    expect(ok(q1, { type: 'Q1', optionId: q1.options![0]!.id }, 5)).toBe(false);
    expect(ok(q1, { type: 'Q5', responses: filled })).toBe(false);
    expect(ok(q4, { type: 'Q4', placements: { ...placed, [slots[1]!]: cards[0]! } })).toBe(false);
    expect(ok(q4, { type: 'Q4', placements: { ...placed, [slots[0]!]: 'nope' } })).toBe(false);
    const { [slots[0]!]: moved, ...rest } = placed;
    expect(ok(q4, { type: 'Q4', placements: { ...rest, nope: moved! } })).toBe(false);
    expect(ok(q5, { type: 'Q5', responses: {} })).toBe(false);
    expect(ok(q5, { type: 'Q5', responses: { ...filled, nope: 'x' } })).toBe(false);
    expect(ok(q5, { type: 'Q5', responses: { ...filled, [blanks[0]!]: '   ' } })).toBe(false);
    expect(ok(q5, { type: 'Q5', responses: { ...filled, [blanks[0]!]: 'abcdef' } })).toBe(false);
  });
});
