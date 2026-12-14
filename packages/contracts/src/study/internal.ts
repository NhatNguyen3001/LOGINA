import { z } from 'zod';
import { AttemptOutcome, AttemptPhase, EndReason, EvaluationTiming, Intent, QuestionType, Stage, SessionStatus } from './enums.js';
import { ClientActionTime } from './events.js';
import { AssignmentId, AttemptId, CommitId, ContentId, IsoTime, LIMITS, ServerEventId, SessionId, Version } from './primitives.js';

/** Server-only (here, not in enums.ts, so the browser entry cannot export it). Never in a participant DTO, URL, log line or client event. */
export const Condition = z.enum(['CC', 'MC', 'NONE']);
export type Condition = z.infer<typeof Condition>;
import { Answer, Choice, Contact, Evidence, FormDocument, Q5Segment } from './public.js';

/**
 * SERVER ONLY. Never imported by apps/web (lint rule in L-1). Content, configuration and server events.
 * Stored document shapes are in backend/DATABASE-SCHEMA.md and live in packages/db/src/study/.
 */

// ---------- study configuration (DEFAULTS.md, ENG-01) ----------

export const StudyConfig = z
  .object({
    studyId: ContentId,
    version: Version,
    status: z.enum(['DRAFT', 'APPROVED', 'RETIRED']),
    isSynthetic: z.boolean(),
    locale: z.literal('vi'),
    questionCount: z.number().int().min(1).max(25),
    enabledTypes: z.array(QuestionType).min(1),
    confidenceLevels: z.array(z.number().int()).min(2).max(7),
    evaluationTiming: EvaluationTiming,
    skipEnabled: z.boolean(),
    sessionTtlSeconds: z.number().int().positive(),
    estimatedMinutes: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }).strict(),
    allocation: z
      .object({
        /** Share of challenged attempts per condition, e.g. { CC: 0.5, MC: 0.5 } with unchallengedShare 0. Must sum to 1 with unchallengedShare. */
        conditionShares: z.object({ CC: z.number().min(0).max(1), MC: z.number().min(0).max(1) }).strict(),
        unchallengedShare: z.number().min(0).max(1),
        /** Balance method per session: exact counts (rounded, remainder random) then CSPRNG shuffle over eligible attempts. */
        method: z.literal('BALANCED_SHUFFLE'),
        /** Q5 attempts never challenged in the synthetic default (D-05). */
        unchallengedTypes: z.array(QuestionType),
        orderPolicy: z.literal('UNIFORM_PERMUTATION'),
        shuffleOptions: z.boolean(),
      })
      .strict(),
    q5: z
      .object({
        maxChars: z.number().int().positive().max(LIMITS.q5ValueMax),
        normalisation: z.object({ unicode: z.literal('NFC'), trim: z.boolean(), collapseWhitespace: z.boolean(), caseSensitive: z.boolean() }).strict(),
      })
      .strict(),
    explanation: z.object({ allowed: z.boolean(), maxChars: z.number().int().positive().max(LIMITS.explanationMax) }).strict(),
    versions: z
      .object({
        questionBank: Version,
        challengeBank: Version,
        information: Version,
        formA: Version,
        formB: Version,
        debrief: Version,
        about: Version,
        scoring: Version,
        allocationPolicy: Version,
        metrics: Version,
      })
      .strict(),
    withdrawalWindowDays: z.number().int().positive(),
    contact: Contact,
  })
  .strict()
  .refine((c) => Math.abs(c.allocation.conditionShares.CC + c.allocation.conditionShares.MC + c.allocation.unchallengedShare - 1) < 1e-9, 'shares must sum to 1');
export type StudyConfig = z.infer<typeof StudyConfig>;

// ---------- content (ENG-02, DB-03) ----------

const AcceptedQ5 = z.object({ blankId: ContentId, accepted: z.array(z.string().min(1)).min(1) }).strict();

export const AnswerKey = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Q1'), optionId: ContentId }).strict(),
  z.object({ type: z.literal('Q4'), placements: z.record(ContentId, ContentId) }).strict(),
  z.object({ type: z.literal('Q5'), blanks: z.array(AcceptedQ5).min(1) }).strict(),
]);
export type AnswerKey = z.infer<typeof AnswerKey>;

export const QuestionContent = z
  .object({
    questionId: ContentId,
    version: Version,
    type: QuestionType,
    questionText: z.string().min(1),
    evidence: z.array(Evidence),
    options: z.array(Choice).optional(),
    slots: z.array(Choice).length(4).optional(),
    cards: z.array(Choice).min(4).optional(),
    segments: z.array(Q5Segment).optional(),
    answerKey: AnswerKey,
    explanation: z.string().min(1),
    /** Which challenge variant matches a locked answer. ANY = one generic text per condition. */
    challengeEligibility: z.enum(['ANY', 'BY_OPTION', 'BY_CORRECTNESS']),
  })
  .strict();
export type QuestionContent = z.infer<typeof QuestionContent>;

export const ChallengeContent = z
  .object({
    challengeId: ContentId,
    version: Version,
    questionId: ContentId,
    condition: z.enum(['CC', 'MC']),
    /** For BY_OPTION: the locked Q1 option this text responds to. For BY_CORRECTNESS: whether the locked answer was correct. */
    appliesTo: z.union([z.object({ kind: z.literal('ANY') }).strict(), z.object({ kind: z.literal('OPTION'), optionId: ContentId }).strict(), z.object({ kind: z.literal('CORRECTNESS'), correct: z.boolean() }).strict()]),
    text: z.string().min(1),
    /** Shown in the debrief for this challenge. */
    correction: z.string().min(1),
  })
  .strict();
export type ChallengeContent = z.infer<typeof ChallengeContent>;

export const StudyTexts = z
  .object({
    information: z.object({ title: z.string(), body: z.string() }).strict(),
    formA: FormDocument,
    formB: FormDocument,
    debrief: z.object({ title: z.string(), body: z.string(), withdrawalInstructions: z.string(), withdrawalDeadlineText: z.string() }).strict(),
    about: z.object({ title: z.string(), body: z.string() }).strict(),
    completion: z.object({ title: z.string(), body: z.string() }).strict(),
    evaluation: z.object({ prompt: z.string(), options: z.record(Intent, z.string()) }).strict(),
  })
  .strict();
export type StudyTexts = z.infer<typeof StudyTexts>;

/** One importable study: what starter-kit/study.synthetic.json contains. Validated as a whole before import. */
export const StudyBundle = z
  .object({
    config: StudyConfig,
    texts: StudyTexts,
    questions: z.array(QuestionContent).min(1),
    challenges: z.array(ChallengeContent),
  })
  .strict();
export type StudyBundle = z.infer<typeof StudyBundle>;

// ---------- allocation and commits (write-once) ----------

export const AttemptPlan = z
  .object({
    attemptId: AttemptId,
    index: z.number().int().positive(),
    questionId: ContentId,
    questionVersion: Version,
    conditionReservation: Condition,
    displayOrder: z
      .object({ optionIds: z.array(ContentId).optional(), slotIds: z.array(ContentId).optional(), cardIds: z.array(ContentId).optional() })
      .strict(),
  })
  .strict();
export type AttemptPlan = z.infer<typeof AttemptPlan>;

/** studySessions/{sid}/allocation/current. Created once at Start with tx.create. Persisted outcome, never a seed. */
export const Allocation = z
  .object({
    sessionId: SessionId,
    studyId: ContentId,
    studyVersion: Version,
    allocationPolicyVersion: Version,
    algorithmVersion: z.literal('crypto-randomInt-v1'),
    attempts: z.array(AttemptPlan).min(1).max(25),
    createdAt: IsoTime,
  })
  .strict();
export type Allocation = z.infer<typeof Allocation>;

/** attempts/{aid}/commits/INITIAL and .../commits/FINAL. Created once with tx.create. */
export const Commit = z
  .object({
    commitId: CommitId,
    attemptId: AttemptId,
    kind: z.enum(['INITIAL', 'FINAL']),
    answer: Answer,
    answerHash: z.string(),
    confidence: z.number().int(),
    actionTime: ClientActionTime,
    committedAt: IsoTime,
    stateVersionAfter: z.number().int().positive(),
  })
  .strict();
export type Commit = z.infer<typeof Commit>;

/** attempts/{aid}/assignment/current. Created once at lock, before any delivery. Delivery is a separate write-once document. */
export const ChallengeAssignment = z
  .object({
    assignmentId: AssignmentId,
    attemptId: AttemptId,
    condition: z.enum(['CC', 'MC']),
    challengeId: ContentId,
    challengeVersion: Version,
    allocationPolicyVersion: Version,
    assignedAt: IsoTime,
  })
  .strict();
export type ChallengeAssignment = z.infer<typeof ChallengeAssignment>;

/** attempts/{aid}/assignment/delivery. Created once, in the transaction that first returns the text (T6), before the response. */
export const ChallengeDelivery = z
  .object({ assignmentId: AssignmentId, attemptId: AttemptId, deliveredAt: IsoTime, serverEventId: ServerEventId })
  .strict();
export type ChallengeDelivery = z.infer<typeof ChallengeDelivery>;

/** evaluations/{aid}/response/final. Created once when the evaluation is submitted or skipped (T9). */
export const EvaluationResponse = z
  .object({
    attemptId: AttemptId,
    decision: z.enum(['SUBMITTED', 'SKIPPED']),
    intent: Intent.nullable(),
    explanation: z.string().max(LIMITS.explanationMax).nullable(),
    actionTime: ClientActionTime,
    decidedAt: IsoTime,
  })
  .strict()
  .refine((r) => (r.decision === 'SUBMITTED' ? r.intent !== null : r.intent === null && r.explanation === null), 'SUBMITTED needs an intent; SKIPPED has none');
export type EvaluationResponse = z.infer<typeof EvaluationResponse>;

// ---------- server events ----------

export const ServerEventType = z.enum([
  'SESSION_CREATED',
  'SESSION_STARTED',
  'SESSION_PAUSED',
  'SESSION_RESUMED',
  'SESSION_ENDED',
  'INITIAL_ANSWER_LOCKED',
  'CHALLENGE_ASSIGNED',
  'CHALLENGE_DELIVERED',
  'FINAL_ANSWER_SUBMITTED',
  'TASK_SKIPPED',
  'EVALUATION_SUBMITTED',
  'EVALUATION_SKIPPED',
  'DEBRIEF_ACKNOWLEDGED',
  'FORM_B_RECORDED',
  'SESSION_BLOCKED',
]);
export type ServerEventType = z.infer<typeof ServerEventType>;

/** studySessions/{sid}/serverEvents/{ssv_...}. Written in the transaction that makes the transition. */
export const ServerEvent = z
  .object({
    eventId: ServerEventId,
    sessionId: SessionId,
    attemptId: AttemptId.nullable(),
    eventType: ServerEventType,
    serverSequence: z.number().int().positive(),
    stateVersion: z.number().int().nonnegative(),
    status: SessionStatus,
    stage: Stage,
    attemptPhase: AttemptPhase.nullable(),
    attemptOutcome: AttemptOutcome.nullable(),
    endReason: EndReason.nullable(),
    /** Restricted: only CHALLENGE_ASSIGNED and CHALLENGE_DELIVERED carry these. */
    assignmentId: AssignmentId.nullable(),
    commitId: CommitId.nullable(),
    clientActionTime: ClientActionTime.nullable(),
    committedAt: IsoTime,
  })
  .strict();
export type ServerEvent = z.infer<typeof ServerEvent>;
