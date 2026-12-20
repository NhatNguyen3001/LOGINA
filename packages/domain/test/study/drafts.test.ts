import { readFileSync } from 'node:fs';
import { StudyBundle } from '@logina/contracts/study/internal';
import { describe, expect, it } from 'vitest';
import { draftFits, emptyDraft } from '../../src/study/drafts.js';

const bundle = StudyBundle.parse(
  JSON.parse(readFileSync(new URL('../../../../tools/study/fixtures/study.synthetic.json', import.meta.url), 'utf8')),
);
const of = (type: string) => bundle.questions.find((q) => q.type === type)!;
const rules = { confidenceLevels: [1, 2, 3, 4], q5MaxChars: 5 };

describe('drafts', () => {
  it('B-05.9 an empty draft fits its question, with every slot and blank present', () => {
    for (const type of ['Q1', 'Q4', 'Q5']) {
      const question = of(type);
      expect(draftFits(question, emptyDraft(question), rules)).toBe(true);
    }
    const q4 = emptyDraft(of('Q4')).answer as { placements: Record<string, null> };
    expect(Object.values(q4.placements)).toEqual([null, null, null, null]);
    const q5 = emptyDraft(of('Q5')).answer as { responses: Record<string, string> };
    expect(Object.values(q5.responses).every((v) => v === '')).toBe(true);
  });

  it('B-05.9 refuses another type, unknown ids, a card used twice, long text and an unknown confidence', () => {
    const q1 = of('Q1');
    const q4 = of('Q4');
    const q5 = of('Q5');
    const slots = q4.slots!.map((s) => s.id);
    const card = q4.cards![0]!.id;
    const blank = q5.segments!.find((s) => s.type === 'BLANK')!.id;
    const fits = (question: typeof q1, answer: Parameters<typeof draftFits>[1]['answer'], confidence: number | null = null) =>
      draftFits(question, { answer, confidence }, rules);

    expect(fits(q1, { type: 'Q1', optionId: q1.options![0]!.id }, 4)).toBe(true);
    expect(fits(q1, { type: 'Q1', optionId: 'nope' })).toBe(false);
    expect(fits(q1, { type: 'Q1', optionId: null }, 5)).toBe(false);
    expect(fits(q1, { type: 'Q5', responses: {} })).toBe(false);
    expect(fits(q4, { type: 'Q4', placements: { [slots[0]!]: card, [slots[1]!]: null } })).toBe(true);
    expect(fits(q4, { type: 'Q4', placements: { [slots[0]!]: card, [slots[1]!]: card } })).toBe(false);
    expect(fits(q4, { type: 'Q4', placements: { nope: card } })).toBe(false);
    expect(fits(q4, { type: 'Q4', placements: { [slots[0]!]: 'nope' } })).toBe(false);
    expect(fits(q5, { type: 'Q5', responses: { [blank]: 'abcde' } })).toBe(true);
    expect(fits(q5, { type: 'Q5', responses: { [blank]: 'abcdef' } })).toBe(false);
    expect(fits(q5, { type: 'Q5', responses: { nope: 'a' } })).toBe(false);
  });
});
