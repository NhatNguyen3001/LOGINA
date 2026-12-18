import type { Firestore } from 'firebase-admin/firestore';
import * as paths from '../paths.js';
import {
  StoredConsentRecord,
  StoredParticipantCode,
  StoredSessionIdentity,
  StoredStudyAudit,
  StoredWithdrawalRequest,
  toStored,
} from '../schemas.js';
import type { StudyTx } from '../tx.js';
import { mutableRepo, writeOnceRepo } from './base.js';

/** Repositories of the study-identity database. */
export const sessionIdentities = writeOnceRepo(paths.sessionIdentity, StoredSessionIdentity);
const codeDocs = writeOnceRepo(paths.participantCode, StoredParticipantCode);
export const participantCodes = {
  ...codeDocs,
  /** The only field of a code record that ever changes. */
  markWithdrawn(tx: StudyTx, db: Firestore, ids: [string], at: string): void {
    tx.update(codeDocs.ref(db, ...ids), toStored({ withdrawnAt: at }) as Record<string, unknown>);
  },
};
export const consentRecords = writeOnceRepo(paths.consentRecord, StoredConsentRecord);
export const withdrawalRequests = mutableRepo(paths.withdrawalRequest, StoredWithdrawalRequest);
export const studyAudit = writeOnceRepo(paths.studyAuditEntry, StoredStudyAudit);
