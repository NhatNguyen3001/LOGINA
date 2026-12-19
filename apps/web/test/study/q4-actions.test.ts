import { expect, it } from 'vitest';
import { applyQ4 } from '@/features/study/task/q4-actions';

it('F-05.1 F-05.2 covers each gesture, the displaced card and the complete resulting state', () => {
  const state = { one: 'a', two: 'b', three: null, four: null };
  const cases = [
    ['c', 'three', 'CARD_PLACED', [], { ...state, three: 'c' }],
    ['a', null, 'CARD_REMOVED', [], { ...state, one: null }],
    ['a', 'three', 'CARD_MOVED', [], { ...state, one: null, three: 'a' }],
    ['c', 'two', 'CARD_REPLACED', ['b'], { ...state, two: 'c' }],
    ['a', 'two', 'CARDS_SWAPPED', ['b'], { ...state, one: 'b', two: 'a' }],
  ] as const;
  for (const [cardId, toSlotId, eventType, affectedCardIds, stateAfter] of cases) {
    expect(applyQ4(state, { cardId, toSlotId })).toMatchObject({ eventType, payload: { cardId, toSlotId, affectedCardIds, stateAfter } });
  }
  expect(applyQ4(state, { cardId: 'a', toSlotId: 'one' })).toBeNull();
  expect(applyQ4(state, { cardId: 'c', toSlotId: null })).toBeNull();
  expect(applyQ4(state, { cardId: 'a', toSlotId: 'invalid' })).toBeNull();
});
