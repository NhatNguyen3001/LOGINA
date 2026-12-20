import { z } from 'zod';
import { Decision, Intent } from './enums.js';
import { ClientActionTime, ClientEvent, EventAck } from './events.js';
import { AttemptId, ClientUuid, ContentId, LIMITS, ParticipantCode, Version } from './primitives.js';
import {
  AboutView,
  Answer,
  CompletionView,
  DebriefView,
  Draft,
  EvaluationView,
  FormDocument,
  ParticipantChallenge,
  ParticipantQuestion,
  SessionView,
  StudyInformation,
} from './public.js';

/** All study routes live under this prefix. Web routes live under /study. */
export const STUDY_API_PREFIX = '/api/v1/study';

const BaseVersion = z.number().int().nonnegative();
const PendingEvents = z.array(ClientEvent).max(LIMITS.pendingEventsPerCommitMax);
const Acknowledgements = z.record(ContentId, z.boolean());

// ---------- requests ----------

export const CreateSessionReq = z
  .object({
    studyId: ContentId,
    studyVersion: Version,
    informationVersion: Version,
    eligibility: z.object({ isAdult: z.boolean(), isUniversityStudent: z.boolean() }).strict(),
    consent: z.object({ consentVersion: Version, decision: z.literal('ACCEPTED'), acknowledgements: Acknowledgements }).strict(),
  })
  .strict();
export type CreateSessionReq = z.infer<typeof CreateSessionReq>;

export const StartReq = z.object({ baseVersion: BaseVersion, codeSavedConfirmed: z.literal(true) }).strict();
export const PauseReq = z.object({ baseVersion: BaseVersion, actionTime: ClientActionTime, pendingEvents: PendingEvents }).strict();
export const ResumeReq = z.object({ baseVersion: BaseVersion, actionTime: ClientActionTime }).strict();
/** actionTime is null only when exiting from CREATED (before Start, no clock yet). */
export const ExitReq = z.object({ baseVersion: BaseVersion, actionTime: ClientActionTime.nullable(), pendingEvents: PendingEvents }).strict();

/** No baseVersion: drafts never change stateVersion. The server keeps the highest draftSeq per attempt and phase. */
export const SaveDraftReq = z
  .object({ attemptId: AttemptId, phase: z.enum(['INITIAL_ANSWERING', 'RECONSIDERATION']), draftSeq: z.number().int().positive(), draft: Draft })
  .strict();
export type SaveDraftReq = z.infer<typeof SaveDraftReq>;

export const CommitReq = z
  .object({
    baseVersion: BaseVersion,
    attemptId: AttemptId,
    answer: Answer,
    confidence: z.number().int(),
    actionTime: ClientActionTime,
    pendingEvents: PendingEvents,
  })
  .strict();
export type CommitReq = z.infer<typeof CommitReq>;

/** No baseVersion (R-17): first call records delivery; later calls return the same text and write nothing. */
export const ChallengeReq = z.object({ attemptId: AttemptId }).strict();
export const SkipReq = z.object({ baseVersion: BaseVersion, attemptId: AttemptId, actionTime: ClientActionTime, pendingEvents: PendingEvents }).strict();

export const EventBatchReq = z
  .object({
    batchId: ClientUuid,
    sequenceEpochId: ClientUuid,
    lastAllocatedSequence: z.number().int().nonnegative(),
    events: z.array(ClientEvent).min(1).max(LIMITS.eventsPerBatchMax),
  })
  .strict();
export type EventBatchReq = z.infer<typeof EventBatchReq>;

export const SaveEvaluationDraftReq = z
  .object({
    attemptId: AttemptId,
    draftSeq: z.number().int().positive(),
    intent: Intent.nullable(),
    explanation: z.string().max(LIMITS.explanationMax).nullable(),
  })
  .strict();

export const SubmitEvaluationReq = z
  .object({
    baseVersion: BaseVersion,
    attemptId: AttemptId,
    decision: z.enum(['SUBMITTED', 'SKIPPED']),
    intent: Intent.nullable(),
    explanation: z.string().max(LIMITS.explanationMax).nullable(),
    actionTime: ClientActionTime,
    pendingEvents: PendingEvents,
  })
  .strict()
  .refine((r) => (r.decision === 'SUBMITTED' ? r.intent !== null : r.intent === null && r.explanation === null), 'SUBMITTED needs an intent; SKIPPED has none');
export type SubmitEvaluationReq = z.infer<typeof SubmitEvaluationReq>;

export const AcknowledgeDebriefReq = z.object({ baseVersion: BaseVersion, debriefVersion: Version }).strict();
export const FinalConsentReq = z
  .object({
    baseVersion: BaseVersion,
    consentVersion: Version,
    decision: Decision.exclude(['PENDING']),
    acknowledgements: Acknowledgements,
  })
  .strict();

// ---------- responses ----------

export const SessionRes = z.object({ session: SessionView }).strict();
export const SessionWithAckRes = z.object({ session: SessionView, eventAck: EventAck }).strict();
export const CreateSessionRes = z.object({ session: SessionView, participantCode: ParticipantCode }).strict();
export const CodeRes = z.object({ participantCode: ParticipantCode }).strict();
export const FormsRes = z.object({ formA: FormDocument, formB: FormDocument }).strict();
export const TaskRes = z.object({ session: SessionView, question: ParticipantQuestion }).strict();
export const DraftRes = z.object({ accepted: z.boolean(), draftSeq: z.number().int().nonnegative() }).strict();
export const ChallengeRes = z.object({ session: SessionView, challenge: ParticipantChallenge }).strict();
export const EvaluationRes = z.object({ session: SessionView, evaluation: EvaluationView }).strict();
export const DebriefRes = z.object({ session: SessionView, debrief: DebriefView }).strict();
/** Form B as pinned to this session: the only version `finalConsent` accepts. `FormsRes` carries the active version's. */
export const FinalFormRes = z.object({ session: SessionView, formB: FormDocument }).strict();
export const CompletionRes = z.object({ session: SessionView, completion: CompletionView }).strict();

// ---------- route table ----------

type Auth = 'PUBLIC' | 'PARTICIPANT';
export interface RouteSpec {
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  auth: Auth;
  /** Idempotency-Key header required. */
  idempotent: boolean;
  /** baseVersion required in the body and checked against session.stateVersion. */
  versioned: boolean;
  request: z.ZodType | null;
  response: z.ZodType;
}

/** Keeps each route's literal type (method, flags and the exact request and response schemas), so clients built from the table stay typed. */
const route = <const R extends RouteSpec>(r: R): R => r;

/** The complete study API. Paths are relative to STUDY_API_PREFIX. Guards per route: API.md section 3. */
export const STUDY_ROUTES = {
  getInformation: route({ method: 'GET', path: '/information', auth: 'PUBLIC', idempotent: false, versioned: false, request: null, response: StudyInformation }),
  getForms: route({ method: 'GET', path: '/consent/forms', auth: 'PUBLIC', idempotent: false, versioned: false, request: null, response: FormsRes }),
  getAbout: route({ method: 'GET', path: '/about', auth: 'PUBLIC', idempotent: false, versioned: false, request: null, response: AboutView }),
  createSession: route({ method: 'POST', path: '/sessions', auth: 'PARTICIPANT', idempotent: true, versioned: false, request: CreateSessionReq, response: CreateSessionRes }),
  getSession: route({ method: 'GET', path: '/session', auth: 'PARTICIPANT', idempotent: false, versioned: false, request: null, response: SessionRes }),
  getCode: route({ method: 'GET', path: '/session/code', auth: 'PARTICIPANT', idempotent: false, versioned: false, request: null, response: CodeRes }),
  start: route({ method: 'POST', path: '/session/start', auth: 'PARTICIPANT', idempotent: true, versioned: true, request: StartReq, response: SessionRes }),
  pause: route({ method: 'POST', path: '/session/pause', auth: 'PARTICIPANT', idempotent: true, versioned: true, request: PauseReq, response: SessionWithAckRes }),
  resume: route({ method: 'POST', path: '/session/resume', auth: 'PARTICIPANT', idempotent: true, versioned: true, request: ResumeReq, response: SessionRes }),
  exit: route({ method: 'POST', path: '/session/exit', auth: 'PARTICIPANT', idempotent: true, versioned: true, request: ExitReq, response: SessionWithAckRes }),
  getTask: route({ method: 'GET', path: '/tasks/current', auth: 'PARTICIPANT', idempotent: false, versioned: false, request: null, response: TaskRes }),
  saveDraft: route({ method: 'PATCH', path: '/tasks/current/draft', auth: 'PARTICIPANT', idempotent: false, versioned: false, request: SaveDraftReq, response: DraftRes }),
  lock: route({ method: 'POST', path: '/tasks/current/lock', auth: 'PARTICIPANT', idempotent: true, versioned: true, request: CommitReq, response: SessionWithAckRes }),
  challenge: route({ method: 'POST', path: '/tasks/current/challenge', auth: 'PARTICIPANT', idempotent: true, versioned: false, request: ChallengeReq, response: ChallengeRes }),
  submit: route({ method: 'POST', path: '/tasks/current/submit', auth: 'PARTICIPANT', idempotent: true, versioned: true, request: CommitReq, response: SessionWithAckRes }),
  skip: route({ method: 'POST', path: '/tasks/current/skip', auth: 'PARTICIPANT', idempotent: true, versioned: true, request: SkipReq, response: SessionWithAckRes }),
  sendEvents: route({ method: 'POST', path: '/events/batch', auth: 'PARTICIPANT', idempotent: false, versioned: false, request: EventBatchReq, response: EventAck }),
  getEvaluation: route({ method: 'GET', path: '/evaluations/current', auth: 'PARTICIPANT', idempotent: false, versioned: false, request: null, response: EvaluationRes }),
  saveEvaluationDraft: route({ method: 'PATCH', path: '/evaluations/current/draft', auth: 'PARTICIPANT', idempotent: false, versioned: false, request: SaveEvaluationDraftReq, response: DraftRes }),
  submitEvaluation: route({ method: 'POST', path: '/evaluations/current', auth: 'PARTICIPANT', idempotent: true, versioned: true, request: SubmitEvaluationReq, response: SessionWithAckRes }),
  getDebrief: route({ method: 'GET', path: '/debrief', auth: 'PARTICIPANT', idempotent: false, versioned: false, request: null, response: DebriefRes }),
  acknowledgeDebrief: route({ method: 'POST', path: '/debrief/acknowledge', auth: 'PARTICIPANT', idempotent: true, versioned: true, request: AcknowledgeDebriefReq, response: SessionRes }),
  getFinalForm: route({ method: 'GET', path: '/consent/final', auth: 'PARTICIPANT', idempotent: false, versioned: false, request: null, response: FinalFormRes }),
  finalConsent: route({ method: 'POST', path: '/consent/final', auth: 'PARTICIPANT', idempotent: true, versioned: true, request: FinalConsentReq, response: SessionRes }),
  getCompletion: route({ method: 'GET', path: '/completion', auth: 'PARTICIPANT', idempotent: false, versioned: false, request: null, response: CompletionRes }),
} as const;
export type StudyRouteName = keyof typeof STUDY_ROUTES;
