import {
  Access,
  ActivePhase,
  AssignmentId,
  AttemptId,
  AttemptOutcome,
  AttemptPhase,
  ClientEvent,
  Condition,
  ContentId,
  Decision,
  DebriefStatus,
  DraftAnswer,
  EndReason,
  EvaluationStatus,
  ExportManifest,
  Intent,
  IsoTime,
  QualityFlag,
  QuestionType,
  SessionId,
  SessionStatus,
  Stage,
  StudyConfig,
  StudyTexts,
  Version,
  WithdrawalResult,
} from '@logina/contracts/study/internal';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';

/**
 * Stored document shapes (DATABASE-SCHEMA). Each schema describes the document with ISO times;
 * toStored/fromStored swap them for Firestore Timestamps.
 */

/** Server-set times are the fields named `*At` (and `at`). Client times inside events and commits keep other names. */
const isServerTime = (key: string, value: unknown): value is string =>
  (key === 'at' || key.endsWith('At')) && typeof value === 'string' && IsoTime.safeParse(value).success;

export function toStored(value: unknown, key = ''): unknown {
  if (isServerTime(key, value)) return Timestamp.fromDate(new Date(value));
  if (Array.isArray(value)) return value.map((item) => toStored(item));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, toStored(item, name)]));
}

export function fromStored(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(fromStored);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, fromStored(item)]));
}

const count = z.number().int().nonnegative();

export const StoredStudy = z.object({ studyId: ContentId, activeVersion: Version, createdAt: IsoTime }).strict();

export const StoredVersion = z
  .object({
    config: StudyConfig,
    texts: StudyTexts,
    questionIds: z.array(ContentId),
    challengeIds: z.array(ContentId),
    contentHash: z.string().min(1),
    isSynthetic: z.boolean(),
    status: z.enum(['DRAFT', 'APPROVED', 'RETIRED']),
    importedAt: IsoTime,
    importedBy: z.string().min(1),
  })
  .strict();

export const StoredStudyControl = z
  .object({ collectionOpen: z.boolean(), changedAt: IsoTime, changedBy: z.string(), reason: z.string() })
  .strict();

export const StoredSession = z
  .object({
    sessionId: SessionId,
    studyId: ContentId,
    studyVersion: Version,
    isSynthetic: z.boolean(),
    pins: z
      .object({
        informationVersion: Version,
        formAVersion: Version,
        formBVersion: Version,
        debriefVersion: Version,
        aboutVersion: Version,
        scoringVersion: Version,
        allocationPolicyVersion: Version,
        metricsVersion: Version,
      })
      .strict(),
    status: SessionStatus,
    stage: Stage,
    endReason: EndReason.nullable(),
    dataUseGate: Access,
    stateVersion: count,
    serverSequence: count,
    createdAt: IsoTime,
    startedAt: IsoTime.nullable(),
    expiresAt: IsoTime.nullable(),
    endedAt: IsoTime.nullable(),
    withdrawnAt: IsoTime.nullable(),
    pausedAt: IsoTime.nullable(),
    pauseCount: count,
    pausedMsServer: count,
    currentAttemptId: AttemptId.nullable(),
    currentPhase: ActivePhase.nullable(),
    currentEvaluationAttemptId: AttemptId.nullable(),
    evaluationQueue: z.array(AttemptId),
    totalQuestions: z.number().int().positive(),
    completedCount: count,
    skippedCount: count,
    formA: z.object({ version: Version, acceptedAt: IsoTime }).strict(),
    formB: z.object({ decision: Decision, version: Version.nullable(), decidedAt: IsoTime.nullable() }).strict(),
    debrief: z.object({ status: DebriefStatus, version: Version.nullable(), acknowledgedAt: IsoTime.nullable() }).strict(),
    events: z
      .object({
        total: count,
        rejectedCap: count,
        lastAllocatedSequence: z.record(z.string(), count),
        /** Marks reported once the session had ended. They admit no event; the export uses them to see a lost tail. */
        reportedAfterEnd: z.record(z.string(), count).optional(),
      })
      .strict(),
  })
  .strict();

const Score = z.object({ correct: z.boolean(), partsCorrect: count, partsTotal: count }).strict();

export const StoredAttempt = z
  .object({
    attemptId: AttemptId,
    index: z.number().int().positive(),
    questionId: ContentId,
    questionVersion: Version,
    type: QuestionType,
    conditionReservation: Condition,
    phase: AttemptPhase,
    outcome: AttemptOutcome.nullable(),
    assignmentId: AssignmentId.nullable(),
    initialScore: Score.nullable(),
    finalScore: Score.nullable(),
    flags: z.array(QualityFlag),
    eventCount: count,
    openedAt: IsoTime.nullable(),
    lockedAt: IsoTime.nullable(),
    deliveredAt: IsoTime.nullable(),
    submittedAt: IsoTime.nullable(),
    closedAt: IsoTime.nullable(),
    skippedInPhase: ActivePhase.nullable(),
  })
  .strict();

export const StoredDraft = z
  .object({ answer: DraftAnswer, confidence: z.number().int().nullable(), draftSeq: count, savedAt: IsoTime })
  .strict();

export const StoredEvaluation = z
  .object({
    attemptId: AttemptId,
    assignmentId: AssignmentId,
    status: EvaluationStatus,
    draft: z.object({ intent: Intent.nullable(), explanation: z.string().nullable() }).strict(),
    draftSeq: count,
    createdAt: IsoTime,
    closedAt: IsoTime.nullable(),
  })
  .strict();

/** The event exactly as received, plus what the server knows about its arrival. */
const received = { receivedAt: IsoTime, via: z.enum(['BATCH', 'COMMIT']), contentHash: z.string(), late: z.boolean() };
export type StoredClientEvent = ClientEvent & {
  receivedAt: string;
  via: 'BATCH' | 'COMMIT';
  contentHash: string;
  late: boolean;
};
export const StoredClientEvent = z.union(
  ClientEvent.options.map((option) => option.extend(received)),
) as unknown as z.ZodType<StoredClientEvent>;

/** No response body: a replay re-reads the current state. */
export const StoredOperation = z
  .object({ route: z.string(), requestHash: z.string(), stateVersionAfter: count, createdAt: IsoTime, expireAt: IsoTime })
  .strict();

export const StoredTombstone = z
  .object({ sessionId: SessionId, studyId: ContentId, withdrawalSeq: count, withdrawnAt: IsoTime })
  .strict();

export const StoredStudyCounter = z.object({ withdrawalSeq: count }).strict();

export const StoredExportJob = ExportManifest.extend({ status: z.enum(['RUNNING', 'PUBLISHED', 'FAILED', 'SUPERSEDED']) });

export const StoredIncludedSession = z.object({ analysisSessionId: z.string().min(1) }).strict();

export const StoredRateLimit = z.object({ count, expireAt: IsoTime }).strict();

export const StoredSessionIdentity = z
  .object({
    uid: z.string().min(1),
    studyId: ContentId,
    sessionId: SessionId,
    codeHmac: z.string().min(1),
    codeCiphertext: z.string().min(1),
    kmsKeyVersion: z.string().min(1),
    createdAt: IsoTime,
  })
  .strict();

export const StoredParticipantCode = z
  .object({ sessionId: SessionId, studyId: ContentId, createdAt: IsoTime, withdrawnAt: IsoTime.nullable() })
  .strict();

export const StoredConsentRecord = z
  .object({
    sessionId: SessionId,
    studyId: ContentId,
    form: z.enum(['A', 'B']),
    version: Version,
    decision: z.enum(['ACCEPTED', 'DECLINED']),
    acknowledgements: z.record(ContentId, z.boolean()),
    decidedAt: IsoTime,
    requestId: z.string(),
  })
  .strict();

export const StoredWithdrawalRequest = WithdrawalResult.extend({
  codeHmac: z.string().min(1),
  channel: z.enum(['EMAIL', 'IN_PERSON', 'OTHER']),
  requestedAt: IsoTime,
  note: z.string().max(500).nullable(),
});

/** Never codes or answers. */
export const StoredStudyAudit = z
  .object({ actor: z.string(), command: z.string(), studyId: ContentId, counts: z.record(z.string(), count), at: IsoTime })
  .strict();

export type StoredStudy = z.infer<typeof StoredStudy>;
export type StoredVersion = z.infer<typeof StoredVersion>;
export type StoredStudyControl = z.infer<typeof StoredStudyControl>;
export type StoredSession = z.infer<typeof StoredSession>;
export type StoredAttempt = z.infer<typeof StoredAttempt>;
export type StoredDraft = z.infer<typeof StoredDraft>;
export type StoredEvaluation = z.infer<typeof StoredEvaluation>;
export type StoredOperation = z.infer<typeof StoredOperation>;
export type StoredTombstone = z.infer<typeof StoredTombstone>;
export type StoredStudyCounter = z.infer<typeof StoredStudyCounter>;
export type StoredExportJob = z.infer<typeof StoredExportJob>;
export type StoredIncludedSession = z.infer<typeof StoredIncludedSession>;
export type StoredRateLimit = z.infer<typeof StoredRateLimit>;
export type StoredSessionIdentity = z.infer<typeof StoredSessionIdentity>;
export type StoredParticipantCode = z.infer<typeof StoredParticipantCode>;
export type StoredConsentRecord = z.infer<typeof StoredConsentRecord>;
export type StoredWithdrawalRequest = z.infer<typeof StoredWithdrawalRequest>;
export type StoredStudyAudit = z.infer<typeof StoredStudyAudit>;
