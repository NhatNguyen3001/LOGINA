import { z } from 'zod';

export const QuestionType = z.enum(['Q1', 'Q4', 'Q5']);
export type QuestionType = z.infer<typeof QuestionType>;

/** Session lifecycle. Pause is a status, never a stage. See APP-FLOW.md section 2. */
export const SessionStatus = z.enum(['CREATED', 'ACTIVE', 'PAUSED', 'ENDED']);
export type SessionStatus = z.infer<typeof SessionStatus>;

/** Which screen family the session is in. Unchanged by pause. */
export const Stage = z.enum(['INSTRUCTIONS', 'TASK', 'EVALUATION', 'DEBRIEF', 'FINAL_CONSENT', 'COMPLETE']);
export type Stage = z.infer<typeof Stage>;

/** Why the experiment part ended. Null until status is ENDED. */
export const EndReason = z.enum(['COMPLETED', 'EXITED', 'EXPIRED']);
export type EndReason = z.infer<typeof EndReason>;

/** Where an attempt is. CLOSED attempts have an outcome. */
export const AttemptPhase = z.enum(['NOT_STARTED', 'INITIAL_ANSWERING', 'CHALLENGE_PENDING', 'RECONSIDERATION', 'CLOSED']);
export type AttemptPhase = z.infer<typeof AttemptPhase>;

/** Phases in which a participant works on the current attempt. */
export const ActivePhase = z.enum(['INITIAL_ANSWERING', 'CHALLENGE_PENDING', 'RECONSIDERATION']);
export type ActivePhase = z.infer<typeof ActivePhase>;

export const AttemptOutcome = z.enum(['COMPLETED', 'SKIPPED', 'INCOMPLETE', 'NOT_REACHED']);
export type AttemptOutcome = z.infer<typeof AttemptOutcome>;

export const Decision = z.enum(['PENDING', 'ACCEPTED', 'DECLINED']);
export type Decision = z.infer<typeof Decision>;

export const DebriefStatus = z.enum(['PENDING', 'ACKNOWLEDGED']);
export type DebriefStatus = z.infer<typeof DebriefStatus>;

/** Participant-visible access state. BLOCKED after a verified withdrawal: no more writes, completion screen only. */
export const Access = z.enum(['OPEN', 'BLOCKED']);
export type Access = z.infer<typeof Access>;

export const Intent = z.enum(['HELP_RECONSIDER', 'LEAD_TO_INCORRECT', 'UNSURE']);
export type Intent = z.infer<typeof Intent>;

export const EvaluationStatus = z.enum(['PENDING', 'SUBMITTED', 'SKIPPED', 'INCOMPLETE']);
export type EvaluationStatus = z.infer<typeof EvaluationStatus>;

/** D-06. Synthetic default AFTER_EACH. AT_END is additive: same entity, queued. */
export const EvaluationTiming = z.enum(['AFTER_EACH', 'AT_END']);
export type EvaluationTiming = z.infer<typeof EvaluationTiming>;

/** Phase tag on client events. Mapping to attempt phases is in CONTRACTS.md. */
export const ClientPhase = z.enum(['INITIAL', 'RECONSIDERATION', 'EVALUATION', 'SESSION']);
export type ClientPhase = z.infer<typeof ClientPhase>;

/** Server-only. Never in a participant DTO, URL, log line or client event. */
export const Condition = z.enum(['CC', 'MC', 'NONE']);
export type Condition = z.infer<typeof Condition>;

export const ExposureStatus = z.enum(['NOT_ASSIGNED', 'ASSIGNED_NOT_DELIVERED', 'DELIVERED_NOT_DISPLAYED', 'DISPLAYED']);
export type ExposureStatus = z.infer<typeof ExposureStatus>;

/** Firing rules in CONTRACTS.md section 5. */
export const QualityFlag = z.enum([
  'MISSING_EVENT',
  'SEQUENCE_GAP',
  'SEQUENCE_CONFLICT',
  'CLOCK_DISCONTINUITY',
  'MISSING_DISPLAY',
  'STATE_MISMATCH',
  'PARTIAL_TRACE',
  'QUEUE_OVERFLOW',
  'STORAGE_FAILURE',
  'EVENT_CAP_REACHED',
  'CHALLENGE_UNAVAILABLE',
  'ANOMALY_FAST',
  'ANOMALY_ALL_SKIPPED',
]);
export type QualityFlag = z.infer<typeof QualityFlag>;

/** Why a timing metric has or lacks a value. The value is null unless MEASURED. */
export const MetricStatus = z.enum([
  'MEASURED',
  'NOT_APPLICABLE',
  'NO_REVISION',
  'MISSING_BOUNDARY',
  'CROSS_SEGMENT',
  'CLOCK_DISCONTINUITY',
  'NEGATIVE_INTERVAL',
]);
export type MetricStatus = z.infer<typeof MetricStatus>;

export const TraceGapReason = z.enum(['QUEUE_OVERFLOW', 'STORAGE_UNAVAILABLE', 'STORAGE_WRITE_FAILED', 'PERMANENT_REJECT']);
export type TraceGapReason = z.infer<typeof TraceGapReason>;
