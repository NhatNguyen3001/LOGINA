import { studyFirestore, uniqueStudyId, type StudyDatabases } from '@logina/test-utils';
import type { DocumentReference } from 'firebase-admin/firestore';
import { afterAll, beforeAll } from 'vitest';
import { newId } from '../../src/repos.js';
import { consentRecords, participantCodes, runStudyTx, sessionIdentities, sessions, type StoredSession } from '../../src/study/index.js';

export const NOW = '2026-12-14T08:00:00.000Z';

export function minimalSession(studyId: string, sessionId: string): StoredSession {
  return {
    sessionId,
    studyId,
    studyVersion: 'synthetic-2026-12-v1',
    isSynthetic: true,
    pins: {
      informationVersion: 'v1',
      formAVersion: 'v1',
      formBVersion: 'v1',
      debriefVersion: 'v1',
      aboutVersion: 'v1',
      scoringVersion: 'v1',
      allocationPolicyVersion: 'v1',
      metricsVersion: 'v1',
    },
    status: 'CREATED',
    stage: 'INSTRUCTIONS',
    endReason: null,
    dataUseGate: 'OPEN',
    stateVersion: 1,
    serverSequence: 0,
    createdAt: NOW,
    startedAt: null,
    expiresAt: null,
    endedAt: null,
    withdrawnAt: null,
    pausedAt: null,
    pauseCount: 0,
    pausedMsServer: 0,
    currentAttemptId: null,
    currentPhase: null,
    currentEvaluationAttemptId: null,
    evaluationQueue: [],
    totalQuestions: 6,
    completedCount: 0,
    skippedCount: 0,
    formA: { version: 'v1', acceptedAt: NOW },
    formB: { decision: 'PENDING', version: null, decidedAt: null },
    debrief: { status: 'PENDING', version: null, acknowledgedAt: null },
    events: { total: 0, rejectedCap: 0, lastAllocatedSequence: {} },
  };
}

export interface StudySessionContext extends StudyDatabases {
  studyId: string;
  sessionId: string;
  uid: string;
  codeHmac: string;
  /** Top-level documents (and their subtrees) to delete after the file's tests. */
  cleanup: DocumentReference[];
}

/** A minimal session made through the repositories under its own study ID; everything is deleted afterwards. */
export function withStudySession(): StudySessionContext {
  const context = { cleanup: [] as DocumentReference[] } as StudySessionContext;

  beforeAll(async () => {
    const { db, identityDb } = studyFirestore();
    const studyId = uniqueStudyId();
    const sessionId = newId('sse');
    const uid = `uid-${studyId}`;
    const codeHmac = `hmac-${studyId}`;
    Object.assign(context, { db, identityDb, studyId, sessionId, uid, codeHmac });
    context.cleanup.push(
      sessions.ref(db, sessionId),
      sessionIdentities.ref(identityDb, uid, studyId),
      participantCodes.ref(identityDb, codeHmac),
      consentRecords.ref(identityDb, sessionId, 'A'),
    );
    await runStudyTx(identityDb, async (tx) => {
      sessionIdentities.create(tx, identityDb, [uid, studyId], {
        uid,
        studyId,
        sessionId,
        codeHmac,
        codeCiphertext: 'ciphertext',
        kmsKeyVersion: 'test',
        createdAt: NOW,
      });
    });
    await runStudyTx(db, async (tx) => sessions.create(tx, db, [sessionId], minimalSession(studyId, sessionId)));
  });

  afterAll(async () => {
    for (const ref of context.cleanup) await ref.firestore.recursiveDelete(ref);
  });

  return context;
}
