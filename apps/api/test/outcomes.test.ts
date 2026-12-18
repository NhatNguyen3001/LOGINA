import { describe, expect, it } from 'vitest';
import { displayNumbers, mistakeGroups, type WrongAnswer } from '../src/services/outcomes.js';

const wrong = (attemptId: string, slot: string, reasonKey: string, reasonParams?: Record<string, string>): WrongAnswer => ({
  attemptId,
  slot,
  verdict: reasonParams ? { reasonKey, reasonParams } : { reasonKey },
});
const order = (groups: ReturnType<typeof mistakeGroups>) => groups.map((g) => `${g.slot}:${g.reasonKey}:${g.attemptIds.length}`);

describe('mistakeGroups ordering', () => {
  it('puts the bigger group first even when its slot comes later', () => {
    const groups = mistakeGroups([wrong('a', 'Q1', 'q1.partial'), wrong('b', 'Q4', 'q4.misfit', { slotId: 'x' }), wrong('c', 'Q4', 'q4.misfit', { slotId: 'x' })]);
    expect(order(groups)).toEqual(['Q4:q4.misfit:2', 'Q1:q1.partial:1']);
  });

  it('breaks a tie on size by slot', () => {
    const groups = mistakeGroups([wrong('a', 'Q3', 'q3.reason'), wrong('b', 'Q1', 'q1.partial'), wrong('c', 'Q2', 'q2.order')]);
    expect(order(groups)).toEqual(['Q1:q1.partial:1', 'Q2:q2.order:1', 'Q3:q3.reason:1']);
  });

  it('breaks a tie on size and slot by reason key', () => {
    const groups = mistakeGroups([wrong('a', 'Q1', 'q1.partial'), wrong('b', 'Q1', 'q1.contradicts'), wrong('c', 'Q1', 'q1.irrelevant')]);
    expect(order(groups)).toEqual(['Q1:q1.contradicts:1', 'Q1:q1.irrelevant:1', 'Q1:q1.partial:1']);
  });

  it('keeps different reason params apart and lists every attempt in a group', () => {
    const groups = mistakeGroups([wrong('a', 'Q4', 'q4.misfit', { slotId: 'x' }), wrong('b', 'Q4', 'q4.misfit', { slotId: 'y' }), wrong('c', 'Q4', 'q4.misfit', { slotId: 'x' })]);
    expect(groups).toEqual([
      { slot: 'Q4', reasonKey: 'q4.misfit', reasonParams: { slotId: 'x' }, attemptIds: ['a', 'c'] },
      { slot: 'Q4', reasonKey: 'q4.misfit', reasonParams: { slotId: 'y' }, attemptIds: ['b'] },
    ]);
  });
});

describe('displayNumbers', () => {
  const at = (millis: number) => ({ toMillis: () => millis });
  it('orders by start time, then by id', () => {
    const numbers = displayNumbers([{ id: 'c', startedAt: at(5) }, { id: 'b', startedAt: at(5) }, { id: 'a', startedAt: at(9) }, { id: 'z', startedAt: at(1) }]);
    expect([...numbers.entries()].sort((x, y) => x[1] - y[1])).toEqual([['z', 1], ['b', 2], ['c', 3], ['a', 4]]);
  });
});
