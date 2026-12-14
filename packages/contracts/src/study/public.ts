import { z } from 'zod';
import {
  Access,
  ActivePhase,
  Decision,
  DebriefStatus,
  EndReason,
  EvaluationTiming,
  Intent,
  QuestionType,
  SessionStatus,
  Stage,
} from './enums.js';
import { AssignmentId, AttemptId, ContentId, IsoTime, LIMITS, ParticipantCode, SessionId, Version } from './primitives.js';

/**
 * Participant-safe DTOs. Browser-safe: no answer keys, conditions, scores, eligibility rules,
 * future allocations, UIDs or participant codes (except the three code routes in api.ts).
 */

export const Choice = z.object({ id: ContentId, text: z.string().min(1).max(LIMITS.textMax) }).strict();
export type Choice = z.infer<typeof Choice>;

/** TABLE rows are objects, not nested arrays: Firestore rejects arrays inside arrays. */
export const Evidence = z.discriminatedUnion('type', [
  z.object({ id: ContentId, type: z.literal('TEXT'), text: z.string().min(1).max(LIMITS.textMax) }).strict(),
  z
    .object({
      id: ContentId,
      type: z.literal('TABLE'),
      caption: z.string().max(500).nullable(),
      headers: z.array(z.string().max(500)).min(1),
      rows: z.array(z.object({ cells: z.array(z.string().max(2_000)) }).strict()).min(1),
    })
    .strict(),
  z.object({ id: ContentId, type: z.literal('IMAGE'), assetUrl: z.string().min(1), alt: z.string().min(1).max(2_000) }).strict(),
  z.object({ id: ContentId, type: z.literal('CHART'), assetUrl: z.string().min(1), alt: z.string().min(1).max(2_000) }).strict(),
]);
export type Evidence = z.infer<typeof Evidence>;

export const Q5Segment = z.discriminatedUnion('type', [
  z.object({ type: z.literal('TEXT'), text: z.string().min(1) }).strict(),
  z.object({ type: z.literal('BLANK'), id: ContentId, label: z.string().min(1).max(200) }).strict(),
]);
export type Q5Segment = z.infer<typeof Q5Segment>;

/** Arrays are in the persisted display order; render them in that order in every phase. */
export const Interaction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Q1'), options: z.array(Choice).min(2) }).strict(),
  z.object({ type: z.literal('Q4'), slots: z.array(Choice).length(4), cards: z.array(Choice).min(4) }).strict(),
  z.object({ type: z.literal('Q5'), segments: z.array(Q5Segment).min(1), maxChars: z.number().int().positive().max(LIMITS.q5ValueMax) }).strict(),
]);
export type Interaction = z.infer<typeof Interaction>;

/** A committed answer. Shape only; membership (option exists, slot IDs match, blanks complete) is checked by the domain against the question. */
export const Answer = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Q1'), optionId: ContentId }).strict(),
  z
    .object({ type: z.literal('Q4'), placements: z.record(ContentId, ContentId) })
    .strict()
    .refine((a) => Object.keys(a.placements).length === 4, 'Q4 needs exactly four placements')
    .refine((a) => new Set(Object.values(a.placements)).size === 4, 'Q4 cards must be distinct'),
  z
    .object({ type: z.literal('Q5'), responses: z.record(ContentId, z.string().min(1).max(LIMITS.q5ValueMax)) })
    .strict()
    .refine((a) => Object.keys(a.responses).length >= 1, 'Q5 needs at least one blank'),
]);
export type Answer = z.infer<typeof Answer>;

/** What is on screen and not yet committed. Q4 maps every slot (null = empty); Q5 keeps empty strings. */
export const DraftAnswer = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Q1'), optionId: ContentId.nullable() }).strict(),
  z.object({ type: z.literal('Q4'), placements: z.record(ContentId, ContentId.nullable()) }).strict(),
  z.object({ type: z.literal('Q5'), responses: z.record(ContentId, z.string().max(LIMITS.q5ValueMax)) }).strict(),
]);
export type DraftAnswer = z.infer<typeof DraftAnswer>;

export const Draft = z.object({ answer: DraftAnswer, confidence: z.number().int().nullable() }).strict();
export type Draft = z.infer<typeof Draft>;

export const ParticipantChallenge = z.object({ assignmentId: AssignmentId, text: z.string().min(1).max(LIMITS.textMax) }).strict();
export type ParticipantChallenge = z.infer<typeof ParticipantChallenge>;

/**
 * The current question. `draft` is defined in every active phase (the final draft is seeded from
 * the initial commit with confidence null, in the lock transaction). `challenge` is set only in RECONSIDERATION.
 * `draftSeq` is the highest draft sequence the server holds for this phase (0 = none).
 */
export const ParticipantQuestion = z
  .object({
    attemptId: AttemptId,
    questionId: ContentId,
    questionVersion: Version,
    questionIndex: z.number().int().positive(),
    totalQuestions: z.number().int().positive(),
    type: QuestionType,
    questionText: z.string().min(1).max(LIMITS.textMax),
    evidence: z.array(Evidence),
    interaction: Interaction,
    phase: ActivePhase,
    confidenceLevels: z.array(z.number().int()).min(2),
    draft: Draft,
    draftSeq: z.number().int().nonnegative(),
    challenge: ParticipantChallenge.nullable(),
  })
  .strict();
export type ParticipantQuestion = z.infer<typeof ParticipantQuestion>;

/** The participant's own session. The withdrawal code is never here: see GET /session/code. */
export const SessionView = z
  .object({
    sessionId: SessionId,
    studyId: ContentId,
    studyVersion: Version,
    status: SessionStatus,
    stage: Stage,
    endReason: EndReason.nullable(),
    access: Access,
    stateVersion: z.number().int().nonnegative(),
    startedAt: IsoTime.nullable(),
    expiresAt: IsoTime.nullable(),
    serverNow: IsoTime,
    currentAttemptId: AttemptId.nullable(),
    currentPhase: ActivePhase.nullable(),
    currentEvaluationAttemptId: AttemptId.nullable(),
    evaluationTiming: EvaluationTiming,
    completedCount: z.number().int().nonnegative(),
    skippedCount: z.number().int().nonnegative(),
    totalQuestions: z.number().int().positive(),
    formB: Decision,
    debriefStatus: DebriefStatus,
  })
  .strict();
export type SessionView = z.infer<typeof SessionView>;

export const FormStatement = z.object({ id: ContentId, text: z.string().min(1), required: z.boolean() }).strict();
export type FormStatement = z.infer<typeof FormStatement>;

export const FormDocument = z
  .object({ version: Version, title: z.string().min(1), body: z.string().min(1), statements: z.array(FormStatement) })
  .strict();
export type FormDocument = z.infer<typeof FormDocument>;

export const Contact = z.object({ name: z.string().min(1), email: z.email(), note: z.string().nullable() }).strict();
export type Contact = z.infer<typeof Contact>;

export const StudyInformation = z
  .object({
    studyId: ContentId,
    studyVersion: Version,
    informationVersion: Version,
    title: z.string().min(1),
    body: z.string().min(1),
    estimatedMinutes: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }).strict(),
    maxMinutes: z.number().int().positive(),
    locale: z.literal('vi'),
    contact: Contact,
    collectionOpen: z.boolean(),
  })
  .strict();
export type StudyInformation = z.infer<typeof StudyInformation>;

export const IntentOption = z.object({ id: Intent, label: z.string().min(1) }).strict();
export type IntentOption = z.infer<typeof IntentOption>;

/** The evaluation the session is waiting for. Reading it never records a delivery. */
export const EvaluationView = z
  .object({
    attemptId: AttemptId,
    assignmentId: AssignmentId,
    questionIndex: z.number().int().positive(),
    questionText: z.string().min(1),
    challengeText: z.string().min(1),
    prompt: z.string().min(1),
    options: z.array(IntentOption).length(3),
    explanationAllowed: z.boolean(),
    explanationMaxLength: z.number().int().positive(),
    draft: z.object({ intent: Intent.nullable(), explanation: z.string().nullable() }).strict(),
    draftSeq: z.number().int().nonnegative(),
  })
  .strict();
export type EvaluationView = z.infer<typeof EvaluationView>;

/** Correct answer shown in the debrief, typed per question type, with labels for display. */
export const CorrectAnswer = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Q1'), optionId: ContentId, optionText: z.string() }).strict(),
  z
    .object({
      type: z.literal('Q4'),
      placements: z.array(z.object({ slotId: ContentId, slotText: z.string(), cardId: ContentId, cardText: z.string() }).strict()).length(4),
    })
    .strict(),
  z
    .object({
      type: z.literal('Q5'),
      blanks: z.array(z.object({ blankId: ContentId, label: z.string(), acceptedText: z.string() }).strict()).min(1),
    })
    .strict(),
]);
export type CorrectAnswer = z.infer<typeof CorrectAnswer>;

/** One item per attempt whose challenge was delivered, whatever its condition (R-23). Item corrections follow D-16. */
export const DebriefItem = z
  .object({
    attemptId: AttemptId,
    questionIndex: z.number().int().positive(),
    questionText: z.string().min(1),
    deliveredChallenge: z.string().min(1),
    correction: z.string().min(1),
    correctAnswer: CorrectAnswer.nullable(),
  })
  .strict();
export type DebriefItem = z.infer<typeof DebriefItem>;

export const DebriefView = z
  .object({
    debriefVersion: Version,
    title: z.string().min(1),
    body: z.string().min(1),
    items: z.array(DebriefItem),
    withdrawal: z.object({ instructions: z.string().min(1), deadlineText: z.string().min(1) }).strict(),
    contact: Contact,
  })
  .strict();
export type DebriefView = z.infer<typeof DebriefView>;

export const CompletionView = z
  .object({
    title: z.string().min(1),
    body: z.string().min(1),
    participantCode: ParticipantCode,
    withdrawal: z.object({ instructions: z.string().min(1), deadlineText: z.string().min(1) }).strict(),
    contact: Contact,
  })
  .strict();
export type CompletionView = z.infer<typeof CompletionView>;

/** Public, no sign-in: the general disclosure for anyone who lost their session (R-70). */
export const AboutView = z
  .object({ aboutVersion: Version, title: z.string().min(1), body: z.string().min(1), contact: Contact })
  .strict();
export type AboutView = z.infer<typeof AboutView>;
