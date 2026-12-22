import {
  Allocation,
  ChallengeAssignment,
  ChallengeContent,
  ChallengeDelivery,
  Commit,
  EvaluationResponse,
  QuestionContent,
  ServerEvent,
} from '@logina/contracts/study/internal';
import type { Firestore } from 'firebase-admin/firestore';
import * as paths from '../paths.js';
import {
  StoredAttempt,
  StoredClientEvent,
  StoredDraft,
  StoredEvaluation,
  StoredExportJob,
  StoredIncludedSession,
  StoredOperation,
  StoredRateLimit,
  StoredSession,
  StoredStudy,
  StoredStudyControl,
  StoredStudyCounter,
  StoredTombstone,
  StoredVersion,
} from '../schemas.js';
import type { StudyTx } from '../tx.js';
import { mutableRepo, writeOnceRepo } from './base.js';

/** Repositories of the (default) database. */
export const studies = mutableRepo(paths.study, StoredStudy);
const versionDocs = writeOnceRepo(paths.version, StoredVersion);
export const versions = {
  ...versionDocs,
  /** The only field of a version that ever changes. */
  setStatus(tx: StudyTx, db: Firestore, ids: [string, string], status: StoredVersion['status']): void {
    tx.update(versionDocs.ref(db, ...ids), { status });
  },
};
export const questions = writeOnceRepo(paths.question, QuestionContent);
export const challenges = writeOnceRepo(paths.challenge, ChallengeContent);
export const studyControls = mutableRepo(paths.studyControl, StoredStudyControl);

export const sessions = mutableRepo(paths.session, StoredSession);
export const allocations = writeOnceRepo(paths.allocation, Allocation);
export const attempts = mutableRepo(paths.attempt, StoredAttempt);
export const drafts = mutableRepo(paths.draft, StoredDraft);
export const commits = writeOnceRepo(paths.commit, Commit);
export const assignments = writeOnceRepo(paths.assignment, ChallengeAssignment);
export const deliveries = writeOnceRepo(paths.delivery, ChallengeDelivery);
export const evaluations = mutableRepo(paths.evaluation, StoredEvaluation);
export const evaluationResponses = writeOnceRepo(paths.evaluationResponse, EvaluationResponse);
export const clientEvents = writeOnceRepo(paths.clientEvent, StoredClientEvent);
export const serverEvents = writeOnceRepo(paths.serverEvent, ServerEvent);
export const operations = writeOnceRepo(paths.operation, StoredOperation);

export const tombstones = writeOnceRepo(paths.tombstone, StoredTombstone);
export const studyCounters = mutableRepo(paths.studyCounter, StoredStudyCounter);
export const exportJobs = mutableRepo(paths.exportJob, StoredExportJob);
export const includedSessions = writeOnceRepo(paths.includedSession, StoredIncludedSession);
export const rateLimits = mutableRepo(paths.rateLimit, StoredRateLimit);
