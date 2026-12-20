import { randomUUID } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { newId } from '../../src/repos.js';
import * as study from '../../src/study/index.js';
import { runStudyTx, type Repo } from '../../src/study/index.js';
import { minimalSession, NOW, withStudySession, type StudySessionContext } from './helpers.js';

const LATER = '2026-12-14T09:30:00.125Z';

interface Sample {
  repo: Repo<unknown, string[]>;
  ids: string[];
  value: object;
  identity?: true;
}

/** One document per repository, all under this file's own IDs. */
function samples(context: StudySessionContext): Record<string, Sample> {
  const { studyId, sessionId } = context;
  const version = 'v1';
  const attemptId = newId('sat');
  const assignmentId = newId('sca');
  const exportId = newId('sex');
  const eventId = randomUUID();
  const clock = randomUUID();
  const actionTime = { clockSegmentId: clock, elapsedMs: 10, clientTimestamp: NOW, sequenceEpochId: clock, lastAllocatedSequence: 0 };
  const form = { version, title: 't', body: 'b', statements: [] };
  const request = { studyId, studyVersion: version, cutoff: NOW, recipientClass: 'CUSTODIAN', recipients: ['a'], files: ['manifest.json'], synthetic: true };
  const s = (repo: unknown, ids: string[], value: object, identity?: true): Sample => ({
    repo: repo as Sample['repo'],
    ids,
    value,
    ...(identity ? { identity } : {}),
  });

  return {
    studies: s(study.studies, [studyId], { studyId, activeVersion: version, createdAt: NOW }),
    versions: s(study.versions, [studyId, version], {
      config: {
        studyId,
        version,
        status: 'DRAFT',
        isSynthetic: true,
        locale: 'vi',
        questionCount: 1,
        enabledTypes: ['Q1'],
        confidenceLevels: [1, 2, 3, 4],
        evaluationTiming: 'AFTER_EACH',
        skipEnabled: true,
        sessionTtlSeconds: 10,
        estimatedMinutes: { min: 1, max: 2 },
        allocation: {
          conditionShares: { CC: 0.5, MC: 0.5 },
          unchallengedShare: 0,
          method: 'BALANCED_SHUFFLE',
          unchallengedTypes: ['Q5'],
          orderPolicy: 'UNIFORM_PERMUTATION',
          shuffleOptions: true,
        },
        q5: { maxChars: 200, normalisation: { unicode: 'NFC', trim: true, collapseWhitespace: true, caseSensitive: true } },
        explanation: { allowed: true, maxChars: 1000 },
        versions: {
          questionBank: version,
          challengeBank: version,
          information: version,
          formA: version,
          formB: version,
          debrief: version,
          about: version,
          scoring: version,
          allocationPolicy: version,
          metrics: version,
        },
        withdrawalWindowDays: 14,
        contact: { name: 'n', email: 'a@example.com', note: null },
      },
      texts: {
        information: { title: 't', body: 'b' },
        formA: form,
        formB: form,
        debrief: { title: 't', body: 'b', withdrawalInstructions: 'i', withdrawalDeadlineText: 'd' },
        about: { title: 't', body: 'b' },
        completion: { title: 't', body: 'b' },
        evaluation: { prompt: 'p', options: { HELP_RECONSIDER: 'a', LEAD_TO_INCORRECT: 'b', UNSURE: 'c' } },
      },
      questionIds: ['q-1'],
      challengeIds: ['c-1'],
      contentHash: 'hash',
      isSynthetic: true,
      status: 'DRAFT',
      importedAt: NOW,
      importedBy: 'test',
    }),
    questions: s(study.questions, [studyId, version, 'q-1'], {
      questionId: 'q-1',
      version,
      type: 'Q1',
      questionText: 'text',
      evidence: [],
      options: [
        { id: 'o-1', text: 'a' },
        { id: 'o-2', text: 'b' },
      ],
      answerKey: { type: 'Q1', optionId: 'o-1' },
      explanation: 'why',
      challengeEligibility: 'ANY',
    }),
    challenges: s(study.challenges, [studyId, version, 'c-1'], {
      challengeId: 'c-1',
      version,
      questionId: 'q-1',
      condition: 'CC',
      appliesTo: { kind: 'ANY' },
      text: 'think',
      correction: 'fix',
    }),
    studyControls: s(study.studyControls, [studyId], { collectionOpen: false, changedAt: NOW, changedBy: 'test', reason: 'r' }),
    sessions: s(study.sessions, [newId('sse')], { ...minimalSession(studyId, sessionId), startedAt: NOW, expiresAt: LATER }),
    allocations: s(study.allocations, [sessionId], {
      sessionId,
      studyId,
      studyVersion: version,
      allocationPolicyVersion: version,
      algorithmVersion: 'crypto-randomInt-v1',
      attempts: [{ attemptId, index: 1, questionId: 'q-1', questionVersion: version, conditionReservation: 'CC', displayOrder: { optionIds: ['o-2', 'o-1'] } }],
      createdAt: NOW,
    }),
    attempts: s(study.attempts, [sessionId, attemptId], {
      attemptId,
      index: 1,
      questionId: 'q-1',
      questionVersion: version,
      type: 'Q1',
      conditionReservation: 'CC',
      phase: 'CLOSED',
      outcome: 'COMPLETED',
      assignmentId,
      initialScore: { correct: true, partsCorrect: 1, partsTotal: 1 },
      finalScore: null,
      flags: ['CHALLENGE_UNAVAILABLE'],
      eventCount: 3,
      openedAt: NOW,
      lockedAt: LATER,
      deliveredAt: null,
      submittedAt: null,
      closedAt: LATER,
      skippedInPhase: null,
    }),
    drafts: s(study.drafts, [sessionId, attemptId, 'INITIAL'], { answer: { type: 'Q1', optionId: null }, confidence: null, draftSeq: 1, savedAt: NOW }),
    commits: s(study.commits, [sessionId, attemptId, 'INITIAL'], {
      commitId: newId('sco'),
      attemptId,
      kind: 'INITIAL',
      answer: { type: 'Q1', optionId: 'o-1' },
      answerHash: 'h',
      confidence: 2,
      actionTime,
      committedAt: NOW,
      stateVersionAfter: 2,
    }),
    assignments: s(study.assignments, [sessionId, attemptId], {
      assignmentId,
      attemptId,
      condition: 'CC',
      challengeId: 'c-1',
      challengeVersion: version,
      allocationPolicyVersion: version,
      assignedAt: NOW,
    }),
    deliveries: s(study.deliveries, [sessionId, attemptId], { assignmentId, attemptId, deliveredAt: NOW, serverEventId: newId('ssv') }),
    evaluations: s(study.evaluations, [sessionId, attemptId], {
      attemptId,
      assignmentId,
      status: 'PENDING',
      draft: { intent: null, explanation: null },
      draftSeq: 0,
      createdAt: NOW,
      closedAt: null,
    }),
    evaluationResponses: s(study.evaluationResponses, [sessionId, attemptId], {
      attemptId,
      decision: 'SUBMITTED',
      intent: 'UNSURE',
      explanation: null,
      actionTime,
      decidedAt: NOW,
    }),
    clientEvents: s(study.clientEvents, [sessionId, eventId], {
      eventId,
      schemaVersion: '0.2',
      attemptId,
      phase: 'INITIAL',
      sequenceEpochId: clock,
      sequenceNumber: 1,
      clockSegmentId: clock,
      clientTimestamp: NOW,
      elapsedMs: 5,
      eventType: 'ANSWER_SELECTED',
      payload: { previousOptionId: null, optionId: 'o-1' },
      receivedAt: LATER,
      via: 'BATCH',
      contentHash: 'h',
      late: false,
    }),
    serverEvents: s(study.serverEvents, [sessionId, newId('ssv')], {
      eventId: newId('ssv'),
      sessionId,
      attemptId: null,
      eventType: 'SESSION_CREATED',
      serverSequence: 1,
      stateVersion: 1,
      status: 'CREATED',
      stage: 'INSTRUCTIONS',
      attemptPhase: null,
      attemptOutcome: null,
      endReason: null,
      assignmentId: null,
      commitId: null,
      clientActionTime: null,
      committedAt: NOW,
    }),
    operations: s(study.operations, [sessionId, randomUUID()], { route: 'start', requestHash: 'h', stateVersionAfter: 2, createdAt: NOW, expireAt: LATER }),
    tombstones: s(study.tombstones, [sessionId], { sessionId, studyId, withdrawalSeq: 1, withdrawnAt: NOW }),
    studyCounters: s(study.studyCounters, [studyId], { withdrawalSeq: 0 }),
    exportJobs: s(study.exportJobs, [exportId], {
      exportId,
      request,
      readTime: NOW,
      maxWithdrawalSeq: 0,
      schemaVersion: version,
      metricVersion: version,
      contentVersions: {},
      counts: { 'manifest.json': 1 },
      sha256: { 'manifest.json': 'a'.repeat(64) },
      excluded: { notEnded: 0, formBNotAccepted: 0, withdrawn: 0, synthetic: 0, windowOpen: 0 },
      generatedAt: NOW,
      publishedAt: null,
      status: 'RUNNING',
    }),
    includedSessions: s(study.includedSessions, [exportId, 'analysis-1'], { analysisSessionId: 'analysis-1' }),
    rateLimits: s(study.rateLimits, [`scope-${studyId}`], { count: 1, expireAt: LATER }),
    sessionIdentities: s(
      study.sessionIdentities,
      [`other-${studyId}`, studyId],
      { uid: `other-${studyId}`, studyId, sessionId, codeHmac: 'h', codeCiphertext: 'c', kmsKeyVersion: '1', createdAt: NOW },
      true,
    ),
    participantCodes: s(study.participantCodes, [`other-${studyId}`], { sessionId, studyId, createdAt: NOW, withdrawnAt: null }, true),
    consentRecords: s(
      study.consentRecords,
      [sessionId, 'B'],
      { sessionId, studyId, form: 'B', version, decision: 'ACCEPTED', acknowledgements: { 'st-1': true }, decidedAt: NOW, requestId: 'r' },
      true,
    ),
    withdrawalRequests: s(
      study.withdrawalRequests,
      [newId('swr')],
      {
        requestId: newId('swr'),
        status: 'VERIFIED',
        withdrawalSeq: null,
        perTarget: {},
        affectedExports: [],
        completedAt: null,
        codeHmac: 'h',
        channel: 'EMAIL',
        requestedAt: NOW,
        note: null,
      },
      true,
    ),
    studyAudit: s(study.studyAudit, [`audit-${studyId}`], { actor: 'a', command: 'study:import', studyId, counts: { questions: 1 }, at: NOW }, true),
  };
}

const WRITE_ONCE = [
  'allocations',
  'assignments',
  'challenges',
  'clientEvents',
  'commits',
  'consentRecords',
  'deliveries',
  'evaluationResponses',
  'includedSessions',
  'operations',
  'participantCodes',
  'questions',
  'serverEvents',
  'sessionIdentities',
  'studyAudit',
  'tombstones',
  'versions',
];

/** Every server-set time in a stored document, by field name. */
function storedTimes(data: unknown, key = ''): unknown[] {
  if (data === null || typeof data !== 'object' || data instanceof Timestamp) return /(At|^at)$/.test(key) && data !== null ? [data] : [];
  return Object.entries(data).flatMap(([name, value]) => storedTimes(value, name));
}

describe('study repositories', () => {
  const context = withStudySession();
  const created = new Map<string, Sample>();

  const create = async (sample: Sample) => {
    const db = sample.identity ? context.identityDb : context.db;
    context.cleanup.push(sample.repo.ref(db, ...sample.ids));
    await runStudyTx(db, async (tx) => sample.repo.create(tx, db, sample.ids, sample.value));
    return db;
  };

  it('B-02.4 each stored schema round-trips (ISO in, Timestamp stored, same ISO out)', async () => {
    const all = samples(context);
    const repos = Object.entries(study).filter(([, value]) => typeof value === 'object' && value !== null && 'create' in value);
    expect(Object.keys(all).sort()).toEqual(repos.map(([name]) => name).sort());

    for (const [name, sample] of Object.entries(all)) {
      const db = await create(sample);
      created.set(name, sample);
      expect(await sample.repo.get(db, sample.ids), name).toEqual(sample.value);
      const raw = (await sample.repo.ref(db, ...sample.ids).get()).data();
      for (const time of storedTimes(raw)) expect(time, name).toBeInstanceOf(Timestamp);
    }
    const event = created.get('clientEvents')!;
    const raw = (await event.repo.ref(context.db, ...event.ids).get()).data()!;
    expect(raw.clientTimestamp).toBe(NOW);
    expect(raw.receivedAt).toBeInstanceOf(Timestamp);
  }, 90_000);

  it('B-02.1 every write-once repository throws ALREADY_EXISTS on a second create', async () => {
    const writeOnce = [...created].filter(([, { repo }]) => !('set' in repo) && !('update' in repo));
    expect(writeOnce.map(([name]) => name).sort()).toEqual(WRITE_ONCE);
    for (const [name, sample] of writeOnce) {
      const db = sample.identity ? context.identityDb : context.db;
      await expect(
        runStudyTx(db, async (tx) => sample.repo.create(tx, db, sample.ids, sample.value)),
        name,
      ).rejects.toMatchObject({ code: 'ALREADY_EXISTS', status: 409 });
    }
  }, 90_000);

  it('B-02.6 a map keyed by content IDs with hyphens is stored and read back unchanged', async () => {
    const { db, sessionId } = context;
    const ids = [sessionId, newId('sat'), 'INITIAL'] as const;
    const draft = (placements: Record<string, string | null>) => ({
      answer: { type: 'Q4' as const, placements },
      confidence: null,
      draftSeq: 1,
      savedAt: NOW,
    });
    await runStudyTx(db, async (tx) => study.drafts.create(tx, db, [...ids], draft({ 'slot-a-1': 'card-x-1', 'slot-b-2': null })));
    await runStudyTx(db, async (tx) => study.drafts.update(tx, db, [...ids], { answer: draft({ 'slot-c-3': 'card-y-2' }).answer }));
    expect(await study.drafts.get(db, [...ids])).toEqual(draft({ 'slot-c-3': 'card-y-2' }));
  });

  it('B-02.4 the narrow updates of write-once documents keep their times as Timestamps', async () => {
    const { db, identityDb } = context;
    const version = created.get('versions')!;
    const code = created.get('participantCodes')!;
    await runStudyTx(db, async (tx) => study.versions.setStatus(tx, db, version.ids as [string, string], 'RETIRED'));
    await runStudyTx(identityDb, async (tx) => study.participantCodes.markWithdrawn(tx, identityDb, code.ids as [string], LATER));
    expect(await study.versions.get(db, version.ids as [string, string])).toMatchObject({ status: 'RETIRED' });
    expect(await study.participantCodes.get(identityDb, code.ids as [string])).toMatchObject({ withdrawnAt: LATER });
  });
});
