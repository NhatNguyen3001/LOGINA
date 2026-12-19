import { newId } from '@logina/db';
import { allocations, attempts, paths, runStudyTx, sessions, type StoredAttempt } from '@logina/db/study';
import { studyFirestore, uniqueStudyId } from '@logina/test-utils';
import type { Firestore } from 'firebase-admin/firestore';
import { Hono } from 'hono';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { minimalSession, NOW } from '../../../../packages/db/test/study/helpers.js';
import { buildWorkerApp } from '../../src/boot.js';
import { loadStudyWorkerEnv } from '../../src/study/config.js';
import { createStudyWorker, type StudyWorkerDeps } from '../../src/study/sweep.js';

const ENV = { STUDY_PROJECT_ID: 'logina-research', STUDY_DATABASE_ID: 'study-test', STUDY_ID: 'logina-study' };
const SCHEDULER = 'study-scheduler@logina-research.iam.gserviceaccount.com';
const URL_ = 'https://study-worker.example.test/internal/study/sweep-expired';
const created: string[] = [];

const app = (studyId: string, overrides: Partial<StudyWorkerDeps> = {}) =>
  createStudyWorker({
    env: loadStudyWorkerEnv({ ...ENV, STUDY_ID: studyId }),
    db: studyFirestore().db,
    verifyToken: async () => ({ email: SCHEDULER, email_verified: true }),
    now: () => new Date(NOW),
    log: () => {},
    ...overrides,
  });
const sweep = (target: ReturnType<typeof app>, token: string | null = 'token') =>
  target.request(URL_, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {} });

/** An untouched ACTIVE session on its first question, expiring at `expiresAt`. */
async function seedSession(studyId: string, expiresAt: string, overrides: Partial<Parameters<typeof sessions.create>[3]> = {}) {
  const { db } = studyFirestore();
  const sessionId = newId('sse');
  const attemptIds = [newId('sat'), newId('sat')];
  created.push(sessionId);
  await runStudyTx(db, async (tx) => {
    sessions.create(tx, db, [sessionId], {
      ...minimalSession(studyId, sessionId),
      status: 'ACTIVE',
      stage: 'TASK',
      stateVersion: 2,
      serverSequence: 2,
      startedAt: '2026-12-14T05:00:00.000Z',
      expiresAt,
      currentAttemptId: attemptIds[0]!,
      currentPhase: 'INITIAL_ANSWERING',
      ...overrides,
    });
    allocations.create(tx, db, [sessionId], {
      sessionId,
      studyId,
      studyVersion: 'synthetic-2026-12-v1',
      allocationPolicyVersion: 'v1',
      algorithmVersion: 'crypto-randomInt-v1',
      createdAt: NOW,
      attempts: attemptIds.map((attemptId, i) => ({
        attemptId,
        index: i + 1,
        questionId: `q${i}`,
        questionVersion: 'v1',
        conditionReservation: 'NONE',
        displayOrder: {},
      })),
    });
    attemptIds.forEach((attemptId, i) =>
      attempts.create(tx, db, [sessionId, attemptId], {
        attemptId,
        index: i + 1,
        questionId: `q${i}`,
        questionVersion: 'v1',
        type: 'Q1',
        conditionReservation: 'NONE',
        phase: i === 0 ? 'INITIAL_ANSWERING' : 'NOT_STARTED',
        outcome: null,
        assignmentId: null,
        initialScore: null,
        finalScore: null,
        flags: [],
        eventCount: 0,
        openedAt: i === 0 ? NOW : null,
        lockedAt: null,
        deliveredAt: null,
        submittedAt: null,
        closedAt: null,
        skippedInPhase: null,
      } satisfies StoredAttempt),
    );
  });
  return sessionId;
}

const read = async (sessionId: string) => {
  const { db } = studyFirestore();
  const collection = async (name: string) => (await db.collection(`${paths.session(sessionId)}/${name}`).get()).docs.map((d) => d.data());
  return { session: (await sessions.get(db, [sessionId]))!, attempts: await collection('attempts'), events: await collection('serverEvents') };
};

afterAll(async () => {
  const { db } = studyFirestore();
  for (const id of created) await db.recursiveDelete(sessions.ref(db, id));
});

describe('expiry sweeper', () => {
  it('B-08.8 the sweeper ends an untouched expired session and skips one already ended', async () => {
    const studyId = uniqueStudyId();
    const past = '2026-12-14T07:00:00.000Z';
    const due = await seedSession(studyId, past);
    const paused = await seedSession(studyId, past, { status: 'PAUSED', pausedAt: '2026-12-14T06:00:00.000Z' });
    const later = await seedSession(studyId, '2026-12-14T09:00:00.000Z');
    const ended = await seedSession(studyId, past, {
      status: 'ENDED',
      stage: 'DEBRIEF',
      endReason: 'EXITED',
      endedAt: past,
      currentAttemptId: null,
      currentPhase: null,
    });
    const blocked = await seedSession(studyId, past, { dataUseGate: 'BLOCKED' });
    const foreign = await seedSession(uniqueStudyId(), past);

    const res = await sweep(app(studyId));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ended: 2, failed: 0 });

    const swept = await read(due);
    expect(swept.session).toMatchObject({ status: 'ENDED', stage: 'DEBRIEF', endReason: 'EXPIRED', endedAt: NOW, stateVersion: 3, serverSequence: 3 });
    expect(swept.attempts.map((a) => a.outcome).sort()).toEqual(['INCOMPLETE', 'NOT_REACHED']);
    expect(swept.events.map((e) => [e.eventType, e.endReason, e.serverSequence])).toEqual([['SESSION_ENDED', 'EXPIRED', 3]]);
    expect((await read(paused)).session).toMatchObject({ status: 'ENDED', endReason: 'EXPIRED', pausedAt: null });
    for (const untouched of [later, ended, blocked, foreign]) expect((await read(untouched)).session.stateVersion).toBe(2);

    expect(await (await sweep(app(studyId))).json()).toEqual({ ended: 0, failed: 0 });
  }, 60_000);

  it('B-08.9 the sweep route refuses a token that is not from study-scheduler', async () => {
    const studyId = uniqueStudyId();
    const due = await seedSession(studyId, '2026-12-14T07:00:00.000Z');
    const verifyToken = vi.fn<StudyWorkerDeps['verifyToken']>(async () => ({ email: SCHEDULER, email_verified: true }));
    expect((await sweep(app(studyId, { verifyToken }), null)).status).toBe(401);
    expect(verifyToken).not.toHaveBeenCalled();
    const badSignature = app(studyId, {
      verifyToken: async () => {
        throw new Error('bad signature');
      },
    });
    expect((await sweep(badSignature)).status).toBe(401);
    for (const payload of [
      { email: 'study-api@logina-research.iam.gserviceaccount.com', email_verified: true },
      { email: SCHEDULER, email_verified: false },
      {},
    ]) {
      expect((await sweep(app(studyId, { verifyToken: async () => payload }))).status).toBe(403);
    }
    expect((await read(due)).session.status).toBe('ACTIVE');

    await sweep(app(studyId, { verifyToken }));
    expect(verifyToken).toHaveBeenCalledWith('token', ['https://study-worker.example.test', URL_]);
  }, 60_000);

  it('B-08.11 buildWorkerApp picks the hackathon worker without APP_MODE and the study worker with APP_MODE=study, which serves only the sweep route', async () => {
    const education = new Hono();
    const study = new Hono();
    const factories = { education: () => education, study: () => study };
    expect(buildWorkerApp({}, factories)).toBe(education);
    expect(buildWorkerApp({ APP_MODE: 'study' }, factories)).toBe(study);
    expect(() => buildWorkerApp({ APP_MODE: 'other' }, factories)).toThrow(/APP_MODE/);

    const real = createStudyWorker({
      env: loadStudyWorkerEnv(ENV),
      db: {} as Firestore,
      verifyToken: async () => ({}),
      now: () => new Date(),
      log: () => {},
    });
    expect(real.routes.map((r) => `${r.method} ${r.path}`)).toEqual(['POST /internal/study/sweep-expired']);
    expect((await real.request('/jobs/run', { method: 'POST' })).status).toBe(404);
  });

  it('B-08.11 loadStudyWorkerEnv refuses another project and needs no secret', () => {
    expect(loadStudyWorkerEnv(ENV)).toMatchObject({ ...ENV, BUILD_SHA: 'dev' });
    expect(() => loadStudyWorkerEnv({ ...ENV, STUDY_PROJECT_ID: 'logina-dev' })).toThrow(/STUDY_PROJECT_ID/);
    expect(() => loadStudyWorkerEnv({ STUDY_PROJECT_ID: 'logina-research' })).toThrow(/STUDY_DATABASE_ID/);
  });
});
