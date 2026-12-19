import type { ClientEvent } from '@logina/contracts/study';

type Q4Event = Extract<ClientEvent, { eventType: 'CARD_PLACED' | 'CARD_REMOVED' | 'CARD_MOVED' | 'CARD_REPLACED' | 'CARDS_SWAPPED' }>;
export type Q4Change = Pick<Q4Event, 'eventType' | 'payload'>;

export function applyQ4(state: Record<string, string | null>, { cardId, toSlotId }: { cardId: string; toSlotId: string | null }): Q4Change | null {
  const fromSlotId = Object.keys(state).find((slot) => state[slot] === cardId) ?? null;
  if (fromSlotId === toSlotId || (toSlotId !== null && !Object.hasOwn(state, toSlotId))) return null;
  const occupant = toSlotId === null ? null : state[toSlotId] ?? null;
  const stateAfter = { ...state };
  if (fromSlotId !== null) stateAfter[fromSlotId] = occupant;
  if (toSlotId !== null) stateAfter[toSlotId] = cardId;
  let eventType: Q4Change['eventType'];
  if (toSlotId === null) eventType = 'CARD_REMOVED';
  else if (fromSlotId === null) eventType = occupant ? 'CARD_REPLACED' : 'CARD_PLACED';
  else eventType = occupant ? 'CARDS_SWAPPED' : 'CARD_MOVED';
  return { eventType, payload: { cardId, toSlotId, fromSlotId, affectedCardIds: occupant ? [occupant] : [], stateAfter } };
}
