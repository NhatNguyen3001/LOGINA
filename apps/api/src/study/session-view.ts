import type { SessionView } from '@logina/contracts/study';
import type { EvaluationTiming } from '@logina/contracts/study/internal';
import type { StoredSession } from '@logina/db/study';

/** The participant-safe view. Fields are picked one by one, so nothing new on the document leaks by default. */
export function toSessionView(session: StoredSession, now: Date, evaluationTiming: EvaluationTiming): SessionView {
  return {
    sessionId: session.sessionId,
    studyId: session.studyId,
    studyVersion: session.studyVersion,
    status: session.status,
    stage: session.stage,
    endReason: session.endReason,
    access: session.dataUseGate,
    stateVersion: session.stateVersion,
    startedAt: session.startedAt,
    expiresAt: session.expiresAt,
    serverNow: now.toISOString(),
    currentAttemptId: session.currentAttemptId,
    currentPhase: session.currentPhase,
    currentEvaluationAttemptId: session.currentEvaluationAttemptId,
    evaluationTiming,
    completedCount: session.completedCount,
    skippedCount: session.skippedCount,
    totalQuestions: session.totalQuestions,
    formB: session.formB.decision,
    debriefStatus: session.debrief.status,
  };
}
