import { ANSWER_ACTION_TYPES, type Answer, type ClientEvent } from '@logina/contracts/study';
import { canonicalHash } from '../hash.js';
import { normalise } from './scoring.js';

const ACTIONS: ReadonlySet<string> = new Set(ANSWER_ACTION_TYPES);
export const isAnswerAction = (event: ClientEvent): boolean => ACTIONS.has(event.eventType);

/** By epoch in order of first appearance, then sequence number. Never by time (BUSINESS-LOGIC section 8). */
export function inOrder<T extends ClientEvent>(events: readonly T[]): T[] {
  const epochs = [...new Set(events.map((e) => e.sequenceEpochId))];
  return [...events].sort((a, b) => epochs.indexOf(a.sequenceEpochId) - epochs.indexOf(b.sequenceEpochId) || a.sequenceNumber - b.sequenceNumber);
}

const filled = (entries: Record<string, string | null>, clean: (value: string) => string = (v) => v) =>
  Object.fromEntries(Object.entries(entries).flatMap(([id, value]) => (value === null || clean(value) === '' ? [] : [[id, clean(value)]])));

/** The answer without what says nothing: empty slots, empty blanks and spacing. */
export function answerHash(answer: Answer | null): string {
  if (answer === null) return canonicalHash(null);
  if (answer.type === 'Q1') return canonicalHash(answer);
  if (answer.type === 'Q4') return canonicalHash({ type: 'Q4', placements: filled(answer.placements) });
  return canonicalHash({ type: 'Q5', responses: filled(answer.responses, normalise) });
}

/** Applies one phase's answer actions to the answer the phase started from. */
export function replayAnswer(type: Answer['type'], start: Answer | null, events: readonly ClientEvent[]): Answer | null {
  let option = start?.type === 'Q1' ? start.optionId : null;
  const slots: Record<string, string | null> = start?.type === 'Q4' ? { ...start.placements } : {};
  const blanks: Record<string, string> = start?.type === 'Q5' ? { ...start.responses } : {};

  for (const event of inOrder(events)) {
    switch (event.eventType) {
      case 'ANSWER_SELECTED':
        option = event.payload.optionId;
        break;
      case 'BLANK_UPDATED':
      case 'BLANK_CLEARED':
        blanks[event.payload.blankId] = event.payload.value;
        break;
      case 'CARD_PLACED':
      case 'CARD_REMOVED':
      case 'CARD_MOVED':
      case 'CARD_REPLACED':
      case 'CARDS_SWAPPED': {
        const { cardId, fromSlotId, toSlotId, affectedCardIds } = event.payload;
        // A swap sends the other card to where this one came from; otherwise that slot empties.
        if (fromSlotId) slots[fromSlotId] = event.eventType === 'CARDS_SWAPPED' ? affectedCardIds[0]! : null;
        if (toSlotId) slots[toSlotId] = cardId;
        break;
      }
    }
  }

  if (type === 'Q1') return option === null ? null : { type, optionId: option };
  if (type === 'Q4') return { type, placements: filled(slots) };
  return { type, responses: filled(blanks) };
}
