import type {
  ActivePhase,
  AttemptOutcome,
  AttemptPhase,
  EndReason,
  EvaluationStatus,
  SessionStatus,
  Stage,
  StudyErrorCode,
} from '@logina/contracts/study/internal';

/** What the guards need of a session: ISO times, and `access` for the stored data use gate. */
export interface SessionState {
  status: SessionStatus;
  stage: Stage;
  access: 'OPEN' | 'BLOCKED';
  stateVersion: number;
  currentAttemptId: string | null;
  currentPhase: ActivePhase | null;
  currentEvaluationAttemptId: string | null;
  expiresAt: string | null;
}

/** APP-FLOW section 2. Anything else is a bug. */
export const LEGAL_COMBINATIONS: ReadonlyArray<{ status: SessionStatus; stages: readonly Stage[] }> = [
  { status: 'CREATED', stages: ['INSTRUCTIONS'] },
  { status: 'ACTIVE', stages: ['TASK', 'EVALUATION'] },
  { status: 'PAUSED', stages: ['TASK', 'EVALUATION'] },
  { status: 'ENDED', stages: ['DEBRIEF', 'FINAL_CONSENT', 'COMPLETE'] },
];

export const isLegal = (s: SessionState): boolean =>
  LEGAL_COMBINATIONS.some((c) => c.status === s.status && c.stages.includes(s.stage)) &&
  (s.stage === 'TASK') === (s.currentAttemptId !== null && s.currentPhase !== null) &&
  (s.stage === 'EVALUATION') === (s.currentEvaluationAttemptId !== null);

export interface GuardRule {
  statuses: readonly SessionStatus[];
  stages?: readonly Stage[];
  phases?: readonly ActivePhase[];
  /** The request names an attempt, which must be the current one (or the one under evaluation). */
  attempt?: 'TASK' | 'EVALUATION';
  /** Refused when access is BLOCKED. */
  writes: boolean;
}

export interface GuardFailure {
  code: StudyErrorCode;
  currentStateVersion?: number;
}

/** API section 3, in order: access, status, stage, phase, attempt identity, baseVersion. Expiry runs before this. */
export function checkGuards(
  s: SessionState,
  rule: GuardRule,
  req: { attemptId?: string | null; baseVersion?: number | null },
): GuardFailure | null {
  if (rule.writes && s.access === 'BLOCKED') return { code: 'SESSION_BLOCKED' };
  if (!rule.statuses.includes(s.status)) {
    if (s.status === 'ENDED') return { code: 'SESSION_ENDED' };
    if (s.status === 'PAUSED') return { code: 'SESSION_PAUSED' };
    return { code: 'INVALID_PHASE' };
  }
  if (rule.stages && !rule.stages.includes(s.stage)) return { code: 'INVALID_PHASE' };
  if (rule.phases && (s.currentPhase === null || !rule.phases.includes(s.currentPhase))) return { code: 'INVALID_PHASE' };
  if (rule.attempt === 'TASK' && req.attemptId !== s.currentAttemptId) return { code: 'INVALID_PHASE' };
  if (rule.attempt === 'EVALUATION' && req.attemptId !== s.currentEvaluationAttemptId) return { code: 'INVALID_PHASE' };
  if (req.baseVersion != null && req.baseVersion !== s.stateVersion) {
    return { code: 'VERSION_CONFLICT', currentStateVersion: s.stateVersion };
  }
  return null;
}

/** One rule per row of API section 3 (the session-bound routes). */
export const ROUTE_GUARDS = {
  start: { statuses: ['CREATED'], stages: ['INSTRUCTIONS'], writes: true },
  pause: { statuses: ['ACTIVE'], stages: ['TASK', 'EVALUATION'], writes: true },
  resume: { statuses: ['PAUSED'], stages: ['TASK', 'EVALUATION'], writes: true },
  exit: { statuses: ['CREATED', 'ACTIVE', 'PAUSED'], writes: true },
  getTask: { statuses: ['ACTIVE'], stages: ['TASK'], writes: false },
  saveDraft: { statuses: ['ACTIVE'], stages: ['TASK'], attempt: 'TASK', writes: true },
  lock: { statuses: ['ACTIVE'], stages: ['TASK'], phases: ['INITIAL_ANSWERING'], attempt: 'TASK', writes: true },
  challenge: { statuses: ['ACTIVE'], stages: ['TASK'], phases: ['CHALLENGE_PENDING', 'RECONSIDERATION'], attempt: 'TASK', writes: true },
  submit: { statuses: ['ACTIVE'], stages: ['TASK'], phases: ['RECONSIDERATION'], attempt: 'TASK', writes: true },
  skip: { statuses: ['ACTIVE'], stages: ['TASK'], phases: ['INITIAL_ANSWERING', 'CHALLENGE_PENDING', 'RECONSIDERATION'], attempt: 'TASK', writes: true },
  getEvaluation: { statuses: ['ACTIVE'], stages: ['EVALUATION'], attempt: 'EVALUATION', writes: false },
  saveEvaluationDraft: { statuses: ['ACTIVE'], stages: ['EVALUATION'], attempt: 'EVALUATION', writes: true },
  submitEvaluation: { statuses: ['ACTIVE'], stages: ['EVALUATION'], attempt: 'EVALUATION', writes: true },
  getDebrief: { statuses: ['ENDED'], stages: ['DEBRIEF', 'FINAL_CONSENT', 'COMPLETE'], writes: false },
  acknowledgeDebrief: { statuses: ['ENDED'], stages: ['DEBRIEF'], writes: true },
  getFinalForm: { statuses: ['ENDED'], stages: ['FINAL_CONSENT'], writes: false },
  finalConsent: { statuses: ['ENDED'], stages: ['FINAL_CONSENT'], writes: true },
  /** Not a write, but a blocked session gets no completion screen data (API section 3). */
  getCompletion: { statuses: ['ENDED'], stages: ['COMPLETE'], writes: true },
} as const satisfies Record<string, GuardRule>;

/** T2: the session fields Start sets. `expiresAt` is fixed here and never extended. */
export function startSession(firstAttemptId: string, now: Date, ttlSeconds: number) {
  return {
    status: 'ACTIVE' as const,
    stage: 'TASK' as const,
    startedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlSeconds * 1000).toISOString(),
    currentAttemptId: firstAttemptId,
    currentPhase: 'INITIAL_ANSWERING' as const,
  };
}

/**
 * EXPIRED when an unfinished session has reached `expiresAt`; the caller applies it before anything else.
 * A blocked session never expires: it belongs to its withdrawal.
 */
export function applyExpiry(s: Pick<SessionState, 'status' | 'access' | 'expiresAt'>, now: Date): 'EXPIRED' | null {
  return s.access !== 'BLOCKED' && s.status !== 'ENDED' && s.expiresAt !== null && now.getTime() >= Date.parse(s.expiresAt) ? 'EXPIRED' : null;
}

export interface EndingAttempt {
  attemptId: string;
  phase: AttemptPhase;
  submittedAt: string | null;
}

/**
 * T13 (and T3 from CREATED): one function for exit, expiry, the last attempt and the sweeper.
 * Returns the fields to change; it closes nothing that is already closed.
 */
export function endSession(
  session: { status: SessionStatus; pausedAt: string | null; pausedMsServer: number },
  attempts: readonly EndingAttempt[],
  evaluations: ReadonlyArray<{ attemptId: string; status: EvaluationStatus }>,
  reason: EndReason,
  now: Date,
) {
  const at = now.toISOString();
  const paused = session.pausedAt === null ? 0 : Math.max(0, now.getTime() - Date.parse(session.pausedAt));
  const outcomeOf = (a: EndingAttempt): AttemptOutcome =>
    a.submittedAt !== null ? 'COMPLETED' : a.phase === 'NOT_STARTED' ? 'NOT_REACHED' : 'INCOMPLETE';
  return {
    session: {
      status: 'ENDED' as const,
      // Before Start there is nothing to debrief.
      stage: session.status === 'CREATED' ? ('COMPLETE' as const) : ('DEBRIEF' as const),
      endReason: reason,
      endedAt: at,
      pausedAt: null,
      pausedMsServer: session.pausedMsServer + paused,
      currentAttemptId: null,
      currentPhase: null,
      currentEvaluationAttemptId: null,
      evaluationQueue: [] as string[],
    },
    attempts: attempts
      .filter((a) => a.phase !== 'CLOSED')
      .map((a) => ({ attemptId: a.attemptId, patch: { phase: 'CLOSED' as const, outcome: outcomeOf(a), closedAt: at } })),
    evaluations: evaluations
      .filter((e) => e.status === 'PENDING')
      .map((e) => ({ attemptId: e.attemptId, patch: { status: 'INCOMPLETE' as const, closedAt: at } })),
  };
}
