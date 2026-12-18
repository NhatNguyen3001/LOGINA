import { createHash } from 'node:crypto';

/**
 * One function per document path (DATABASE-SCHEMA). Every export here is a path function:
 * the deletion registry test walks them all, so keep other helpers out of this file.
 */
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

// ---------- database (default): content ----------
export const study = (studyId: string) => `studies/${studyId}`;
export const version = (studyId: string, v: string) => `${study(studyId)}/versions/${v}`;
export const question = (studyId: string, v: string, questionId: string) => `${version(studyId, v)}/questions/${questionId}`;
export const challenge = (studyId: string, v: string, challengeId: string) => `${version(studyId, v)}/challenges/${challengeId}`;
export const studyControl = (studyId: string) => `studyControls/${studyId}`;

// ---------- database (default): a session and everything under it ----------
export const session = (sessionId: string) => `studySessions/${sessionId}`;
export const allocation = (sessionId: string) => `${session(sessionId)}/allocation/current`;
export const attempt = (sessionId: string, attemptId: string) => `${session(sessionId)}/attempts/${attemptId}`;
export const draft = (sessionId: string, attemptId: string, kind: string) => `${attempt(sessionId, attemptId)}/drafts/${kind}`;
export const commit = (sessionId: string, attemptId: string, kind: string) => `${attempt(sessionId, attemptId)}/commits/${kind}`;
export const assignment = (sessionId: string, attemptId: string) => `${attempt(sessionId, attemptId)}/assignment/current`;
export const delivery = (sessionId: string, attemptId: string) => `${attempt(sessionId, attemptId)}/assignment/delivery`;
export const evaluation = (sessionId: string, attemptId: string) => `${session(sessionId)}/evaluations/${attemptId}`;
export const evaluationResponse = (sessionId: string, attemptId: string) => `${evaluation(sessionId, attemptId)}/response/final`;
export const clientEvent = (sessionId: string, eventId: string) => `${session(sessionId)}/clientEvents/${eventId}`;
export const serverEvent = (sessionId: string, eventId: string) => `${session(sessionId)}/serverEvents/${eventId}`;
export const operation = (sessionId: string, idempotencyKey: string) => `${session(sessionId)}/operations/${sha256(idempotencyKey)}`;

// ---------- database (default): study-level records ----------
export const tombstone = (sessionId: string) => `withdrawnSessions/${sessionId}`;
export const studyCounter = (studyId: string) => `studyCounters/${studyId}`;
export const exportJob = (exportId: string) => `exportJobs/${exportId}`;
export const includedSession = (exportId: string, analysisSessionId: string) => `${exportJob(exportId)}/included/${analysisSessionId}`;
export const rateLimit = (scope: string) => `rateLimits/${sha256(scope)}`;

// ---------- database study-identity ----------
export const sessionIdentity = (uid: string, studyId: string) => `sessionIdentities/${sha256(`${uid}:${studyId}`)}`;
export const participantCode = (codeHmac: string) => `participantCodes/${codeHmac}`;
export const consentRecord = (sessionId: string, form: string) => `consentRecords/${sessionId}_${form}`;
export const withdrawalRequest = (requestId: string) => `withdrawalRequests/${requestId}`;
export const studyAuditEntry = (auditId: string) => `studyAudit/${auditId}`;
