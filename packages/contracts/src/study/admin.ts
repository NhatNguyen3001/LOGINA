import { z } from 'zod';
import { ContentId, ExportId, IsoTime, ParticipantCode, Version, WithdrawalRequestId } from './primitives.js';

/**
 * SERVER ONLY. Inputs and outputs of the custodian CLI tools in tools/study/ (run with the custodian's
 * impersonated service account). No admin HTTP endpoints exist.
 */

export const ExportFile = z.enum([
  'manifest.json',
  'sessions.jsonl',
  'attempts.jsonl',
  'client_events.jsonl',
  'server_events.jsonl',
  'evaluations.jsonl',
  'content.json',
  'session_summary.csv',
  'task_analysis.csv',
  'data_dictionary.json',
  'quality_report.json',
]);
export type ExportFile = z.infer<typeof ExportFile>;

export const RecipientClass = z.enum(['CUSTODIAN', 'DETAILED_AUTHORIZED', 'PROCESSED_APPROVED']);
export type RecipientClass = z.infer<typeof RecipientClass>;

/** `pnpm study:export --request <file.json>` */
export const ExportRequest = z
  .object({
    studyId: ContentId,
    studyVersion: Version,
    /** Sessions that ended before this instant are candidates. */
    cutoff: IsoTime,
    recipientClass: RecipientClass,
    recipients: z.array(z.string().min(1)).min(1),
    files: z.array(ExportFile).min(1),
    /** Synthetic exports are allowed only for synthetic studies and never mixed with real ones. */
    synthetic: z.boolean(),
  })
  .strict();
export type ExportRequest = z.infer<typeof ExportRequest>;

export const ExportManifest = z
  .object({
    exportId: ExportId,
    request: ExportRequest,
    readTime: IsoTime,
    maxWithdrawalSeq: z.number().int().nonnegative(),
    schemaVersion: Version,
    metricVersion: Version,
    contentVersions: z.record(z.string(), Version),
    /** Only the requested files: zod 4 makes an enum-keyed z.record require every key, so these are partial. */
    counts: z.partialRecord(ExportFile, z.number().int().nonnegative()),
    sha256: z.partialRecord(ExportFile, z.string().regex(/^[0-9a-f]{64}$/)),
    excluded: z.object({ notEnded: z.number().int(), formBNotAccepted: z.number().int(), withdrawn: z.number().int(), synthetic: z.number().int(), windowOpen: z.number().int() }).strict(),
    generatedAt: IsoTime,
    publishedAt: IsoTime.nullable(),
  })
  .strict();
export type ExportManifest = z.infer<typeof ExportManifest>;

/** `pnpm study:withdraw --code XXXXX-XXXXX-X --channel email` (custodian enters the code from the participant's message). */
export const WithdrawalInput = z
  .object({ participantCode: ParticipantCode, requestedAt: IsoTime, channel: z.enum(['EMAIL', 'IN_PERSON', 'OTHER']), note: z.string().max(500).nullable() })
  .strict();
export type WithdrawalInput = z.infer<typeof WithdrawalInput>;

export const WithdrawalStatus = z.enum(['REQUESTED', 'VERIFIED', 'PROCESSING', 'COMPLETED', 'PARTIAL', 'FAILED']);
export type WithdrawalStatus = z.infer<typeof WithdrawalStatus>;

export const WithdrawalResult = z
  .object({
    requestId: WithdrawalRequestId,
    status: WithdrawalStatus,
    withdrawalSeq: z.number().int().positive().nullable(),
    perTarget: z.record(z.string(), z.enum(['PENDING', 'DELETED', 'VERIFIED_EMPTY', 'FAILED'])),
    affectedExports: z.array(ExportId),
    completedAt: IsoTime.nullable(),
  })
  .strict();
export type WithdrawalResult = z.infer<typeof WithdrawalResult>;

/** `pnpm study:debrief-lookup --code ...`: item corrections for a participant who lost their browser (R-70, D-16). */
export const DebriefLookupResult = z
  .object({ found: z.boolean(), items: z.array(z.object({ questionIndex: z.number().int(), deliveredChallenge: z.string(), correction: z.string() }).strict()) })
  .strict();
export type DebriefLookupResult = z.infer<typeof DebriefLookupResult>;
