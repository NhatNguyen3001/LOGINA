import { z } from 'zod';

/** Contract version. Bumped by the lead only; announced with a new package build. */
export const STUDY_CONTRACTS_VERSION = '0.4.0';
/** Event schema version carried by every client event. */
export const STUDY_EVENT_SCHEMA_VERSION = '0.2';

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const prefixed = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_${ULID}$`));

/** Author-assigned content IDs: questions, options, cards, slots, blanks, challenges, statements. Safe as Firestore map keys. */
export const ContentId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
export type ContentId = z.infer<typeof ContentId>;

/** Server-created IDs: prefixed ULIDs from `newId(prefix)` in packages/db. */
export const SessionId = prefixed('sse');
export const AttemptId = prefixed('sat');
export const AssignmentId = prefixed('sca');
export const CommitId = prefixed('sco');
export const ServerEventId = prefixed('ssv');
export const ExportId = prefixed('sex');
export const WithdrawalRequestId = prefixed('swr');

/**
 * Withdrawal code: 10 Crockford base32 characters (50 bits, from crypto.randomInt) plus 1 Crockford check
 * character, shown as XXXXX-XXXXX-X. Normalise input to upper case and map I/L to 1 and O to 0 before checking.
 * Not a login. Never in URLs, logs, exports or client events.
 */
export const ParticipantCode = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z*~$=U]$/);
export type ParticipantCode = z.infer<typeof ParticipantCode>;

/** Client-created IDs: `crypto.randomUUID()`. */
export const ClientUuid = z.uuid();

/** Versions are opaque strings such as `synthetic-2026-12-v1`. */
export const Version = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);

/** UTC ISO 8601 with milliseconds and Z, e.g. 2026-12-14T08:00:00.000Z. */
export const IsoTime = z.iso.datetime();

/** Non-negative integer milliseconds. */
export const Millis = z.number().int().nonnegative();

/** Absolute ceilings enforced by the schema. Tighter, configurable limits are in DEFAULTS.md and enforced by the domain. */
export const LIMITS = {
  textMax: 20_000,
  q5ValueMax: 1_000,
  explanationMax: 2_000,
  eventsPerBatchMax: 100,
  pendingEventsPerCommitMax: 100,
} as const;
