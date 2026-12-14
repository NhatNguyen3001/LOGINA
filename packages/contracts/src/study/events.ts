import { z } from 'zod';
import { ClientPhase, Intent, TraceGapReason } from './enums.js';
import { AssignmentId, AttemptId, ClientUuid, ContentId, IsoTime, LIMITS, Millis, STUDY_EVENT_SCHEMA_VERSION } from './primitives.js';

/**
 * Client events: meaningful observations from the browser. Rules (CONTRACTS.md section 4):
 * - Emitted only on a real change of local state; never on restore, prefill or a no-op.
 * - `sequenceNumber` comes from the IndexedDB meta store, allocated in the same transaction as the outbox put.
 * - `sequenceEpochId` changes whenever the counter cannot be read back (storage cleared or unavailable).
 * - `clockSegmentId` changes on every page load and on `pageshow` with `persisted === true`.
 * - `elapsedMs` is `performance.now()` in that segment; `clientTimestamp` is wall time, never used for ordering.
 */
export const ClientEventBase = z
  .object({
    eventId: ClientUuid,
    schemaVersion: z.literal(STUDY_EVENT_SCHEMA_VERSION),
    attemptId: AttemptId.nullable(),
    phase: ClientPhase,
    sequenceEpochId: ClientUuid,
    sequenceNumber: z.number().int().positive(),
    clockSegmentId: ClientUuid,
    clientTimestamp: IsoTime,
    elapsedMs: Millis,
  })
  .strict();

const event = <T extends string, P extends z.ZodRawShape>(eventType: T, payload: P) =>
  ClientEventBase.extend({ eventType: z.literal(eventType), payload: z.object(payload).strict() }).strict();

const Q4State = z.record(ContentId, ContentId.nullable());
const cardPayload = {
  cardId: ContentId,
  fromSlotId: ContentId.nullable(),
  toSlotId: ContentId.nullable(),
  affectedCardIds: z.array(ContentId).max(1),
  stateAfter: Q4State,
};

export const TaskDisplayed = event('TASK_DISPLAYED', {
  displayOrdinal: z.number().int().positive(),
  evidenceLoadMs: Millis,
  assetsFailed: z.number().int().nonnegative(),
});
export const AnswerSelected = event('ANSWER_SELECTED', { previousOptionId: ContentId.nullable(), optionId: ContentId });
/** Bank to empty slot. */
export const CardPlaced = event('CARD_PLACED', cardPayload);
/** Slot back to bank. */
export const CardRemoved = event('CARD_REMOVED', cardPayload);
/** Slot to empty slot. */
export const CardMoved = event('CARD_MOVED', cardPayload);
/** Bank card onto occupied slot; the displaced card (affectedCardIds[0]) returns to the bank. */
export const CardReplaced = event('CARD_REPLACED', cardPayload);
/** Occupied slot onto occupied slot; the two cards trade places (affectedCardIds[0] is the other card). */
export const CardsSwapped = event('CARDS_SWAPPED', cardPayload);
export const BlankUpdated = event('BLANK_UPDATED', {
  blankId: ContentId,
  previousValue: z.string().max(LIMITS.q5ValueMax),
  value: z.string().min(1).max(LIMITS.q5ValueMax),
});
export const BlankCleared = event('BLANK_CLEARED', {
  blankId: ContentId,
  previousValue: z.string().min(1).max(LIMITS.q5ValueMax),
  value: z.literal(''),
});
export const ConfidenceSelected = event('CONFIDENCE_SELECTED', { previousValue: z.number().int().nullable(), value: z.number().int() });
export const ChallengeDisplayed = event('CHALLENGE_DISPLAYED', { assignmentId: AssignmentId, displayOrdinal: z.number().int().positive() });
export const EvaluationDisplayed = event('EVALUATION_DISPLAYED', { assignmentId: AssignmentId, displayOrdinal: z.number().int().positive() });
export const ChallengeIntentSelected = event('CHALLENGE_INTENT_SELECTED', { previousIntent: Intent.nullable(), intent: Intent });
/** Lengths only: explanation text is never copied into events (R-58). */
export const ExplanationUpdated = event('EXPLANATION_UPDATED', { previousLength: z.number().int().nonnegative(), length: z.number().int().nonnegative() });
/** Client-side loss the server could not otherwise see. Has a reserved outbox slot; also copied into the next commit. */
export const TraceGapReported = event('TRACE_GAP_REPORTED', {
  reason: TraceGapReason,
  lostSequenceEpochId: ClientUuid,
  fromSequence: z.number().int().positive(),
  toSequence: z.number().int().positive(),
  droppedCount: z.number().int().nonnegative(),
});

export const ClientEvent = z.discriminatedUnion('eventType', [
  TaskDisplayed,
  AnswerSelected,
  CardPlaced,
  CardRemoved,
  CardMoved,
  CardReplaced,
  CardsSwapped,
  BlankUpdated,
  BlankCleared,
  ConfidenceSelected,
  ChallengeDisplayed,
  EvaluationDisplayed,
  ChallengeIntentSelected,
  ExplanationUpdated,
  TraceGapReported,
]);
export type ClientEvent = z.infer<typeof ClientEvent>;
export type ClientEventType = ClientEvent['eventType'];

/** Answer actions count as selections and revisions; confidence and display events never do (CONTRACTS.md section 6). */
export const ANSWER_ACTION_TYPES = [
  'ANSWER_SELECTED',
  'CARD_PLACED',
  'CARD_REMOVED',
  'CARD_MOVED',
  'CARD_REPLACED',
  'CARDS_SWAPPED',
  'BLANK_UPDATED',
  'BLANK_CLEARED',
] as const satisfies readonly ClientEventType[];

/** Time of an explicit action (lock, submit, skip, pause, resume, exit, evaluation), captured before the request. */
export const ClientActionTime = z
  .object({
    clockSegmentId: ClientUuid,
    elapsedMs: Millis,
    clientTimestamp: IsoTime,
    sequenceEpochId: ClientUuid,
    lastAllocatedSequence: z.number().int().nonnegative(),
  })
  .strict();
export type ClientActionTime = z.infer<typeof ClientActionTime>;

export const RejectedEvent = z
  .object({
    eventId: z.string(),
    code: z.enum(['EVENT_INVALID', 'EVENT_ID_CONFLICT', 'EVENT_PHASE_MISMATCH', 'EVENT_CAP_REACHED', 'EVENT_TOO_LATE']),
    retryable: z.boolean(),
  })
  .strict();
export type RejectedEvent = z.infer<typeof RejectedEvent>;

/** Remove accepted and duplicate IDs from the outbox; keep retryable rejects; drop non-retryable ones and report them with TRACE_GAP_REPORTED. */
export const EventAck = z
  .object({ acceptedIds: z.array(z.string()), duplicateIds: z.array(z.string()), rejected: z.array(RejectedEvent) })
  .strict();
export type EventAck = z.infer<typeof EventAck>;
