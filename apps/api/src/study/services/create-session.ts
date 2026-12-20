import type { CreateSessionReq, SessionView } from '@logina/contracts/study';
import type { StudyBundle } from '@logina/contracts/study/internal';
import { newId } from '@logina/db';
import {
  consentRecords,
  operations,
  participantCodes,
  runStudyTx,
  serverEvents,
  sessionIdentities,
  sessions,
  type StoredConsentRecord,
  type StoredOperation,
  type StoredSession,
  type StoredSessionIdentity,
} from '@logina/db/study';
import { canonicalHash } from '@logina/domain';
import { codeHmac, generateCode } from '../codes.js';
import { StudyError } from '../errors.js';
import { consumeRate, refundRate } from '../middleware/rate-limit.js';
import { expireIfDue } from '../run-transition.js';
import { readCollectionOpen } from './collection.js';
import { revealCode, viewOf, type SessionDeps } from './session.js';

const CODE_TRIES = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CreateSessionInput {
  uid: string;
  address: string | undefined;
  idempotencyKey: string;
  requestId: string;
  body: CreateSessionReq;
}

export interface CreatedSession {
  session: SessionView;
  participantCode: string;
  replay: boolean;
}

/** A session that already exists is either this request again or a second one. */
function checkReplay(operation: StoredOperation | null, requestHash: string): void {
  if (!operation) throw new StudyError('ALREADY_EXISTS', 'This browser already has a session.');
  if (operation.requestHash !== requestHash) throw new StudyError('IDEMPOTENCY_KEY_REUSED', 'This key was used for a different request.');
}

async function checkRequest(deps: SessionDeps, body: CreateSessionReq): Promise<StudyBundle> {
  const { env } = deps;
  const content = await deps.content.getVersion(env.STUDY_ID, env.STUDY_ACTIVE_VERSION);
  const { config, texts } = content;
  if (body.studyId !== env.STUDY_ID) throw new StudyError('VALIDATION_FAILED', 'Unknown study.');
  const current =
    body.studyVersion === config.version &&
    body.informationVersion === config.versions.information &&
    body.consent.consentVersion === texts.formA.version;
  if (!current) throw new StudyError('INVALID_CONSENT_VERSION', 'The forms have changed.');
  const { acknowledgements } = body.consent;
  const statements = texts.formA.statements;
  if (Object.keys(acknowledgements).some((id) => !statements.some((s) => s.id === id))) {
    throw new StudyError('VALIDATION_FAILED', 'Unknown statement.');
  }
  if (statements.some((s) => s.required && acknowledgements[s.id] !== true)) {
    throw new StudyError('CONSENT_REQUIRED', 'A required statement is not acknowledged.');
  }
  if (!(await readCollectionOpen(env, deps.db, config))) {
    throw new StudyError('COLLECTION_CLOSED', 'The study is not collecting.');
  }
  return content;
}

/**
 * The identity half, written first (DATABASE-SCHEMA section 2). An identity another request left is
 * returned as it is, so its session ID and code are the ones the session gets.
 */
async function createIdentity(deps: SessionDeps, input: CreateSessionInput): Promise<StoredSessionIdentity> {
  const { identityDb, env, rng } = deps;
  const { uid, body } = input;
  const studyId = env.STUDY_ID;
  const sessionId = newId('sse');
  for (let attempt = 0; attempt < CODE_TRIES; attempt++) {
    // Generated and encrypted outside the transaction, so a Firestore retry reuses them.
    const code = generateCode(rng);
    const hmac = codeHmac(code, env.STUDY_CODE_HMAC_SECRET);
    const { ciphertext, keyVersion } = await deps.cipher.encrypt(code);
    const createdAt = deps.now().toISOString();
    const identity: StoredSessionIdentity = {
      uid,
      studyId,
      sessionId,
      codeHmac: hmac,
      codeCiphertext: ciphertext,
      kmsKeyVersion: keyVersion,
      createdAt,
    };
    const written = await runStudyTx(identityDb, async (tx) => {
      const existing = await sessionIdentities.get(identityDb, [uid, studyId], tx);
      if (existing) return existing;
      if (await participantCodes.get(identityDb, [hmac], tx)) return null;
      participantCodes.create(tx, identityDb, [hmac], { sessionId, studyId, createdAt, withdrawnAt: null });
      sessionIdentities.create(tx, identityDb, [uid, studyId], identity);
      consentRecords.create(tx, identityDb, [sessionId, 'A'], {
        sessionId,
        studyId,
        form: 'A',
        version: body.consent.consentVersion,
        decision: body.consent.decision,
        acknowledgements: body.consent.acknowledgements,
        decidedAt: createdAt,
        requestId: input.requestId,
      });
      return identity;
    });
    if (written) return written;
  }
  throw new StudyError('INTERNAL', 'Something went wrong. Please try again.');
}

function newSession(content: StudyBundle, sessionId: string, consent: StoredConsentRecord, createdAt: string): StoredSession {
  const { config } = content;
  const { versions } = config;
  return {
    sessionId,
    studyId: config.studyId,
    studyVersion: config.version,
    isSynthetic: config.isSynthetic,
    pins: {
      informationVersion: versions.information,
      // What the participant actually accepted, even if this session is completed by a later retry.
      formAVersion: consent.version,
      formBVersion: versions.formB,
      debriefVersion: versions.debrief,
      aboutVersion: versions.about,
      scoringVersion: versions.scoring,
      allocationPolicyVersion: versions.allocationPolicy,
      metricsVersion: versions.metrics,
    },
    status: 'CREATED',
    stage: 'INSTRUCTIONS',
    endReason: null,
    dataUseGate: 'OPEN',
    stateVersion: 1,
    serverSequence: 1,
    createdAt,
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
    totalQuestions: config.questionCount,
    completedCount: 0,
    skippedCount: 0,
    formA: { version: consent.version, acceptedAt: consent.decidedAt },
    formB: { decision: 'PENDING', version: null, decidedAt: null },
    debrief: { status: 'PENDING', version: null, acknowledgedAt: null },
    events: { total: 0, rejectedCap: 0, lastAllocatedSequence: {} },
  };
}

/** T1. */
export async function createSession(deps: SessionDeps, input: CreateSessionInput): Promise<CreatedSession> {
  const { db, identityDb, env } = deps;
  const { uid, idempotencyKey, body } = input;
  // First of all: an ineligible person leaves nothing anywhere, not even a rate counter.
  if (!body.eligibility.isAdult || !body.eligibility.isUniversityStudent) {
    throw new StudyError('NOT_ELIGIBLE', 'Not eligible for this study.');
  }

  const requestHash = canonicalHash({ route: 'createSession', body });
  const read = async (identity: StoredSessionIdentity) => ({
    session: await sessions.get(db, [identity.sessionId]),
    operation: await operations.get(db, [identity.sessionId, idempotencyKey]),
  });
  const answer = async (identity: StoredSessionIdentity, session: StoredSession, replay: boolean): Promise<CreatedSession> => ({
    session: await viewOf(deps, await expireIfDue(db, session, deps.now())),
    participantCode: await revealCode(deps, identity, session),
    replay,
  });

  let identity = await sessionIdentities.get(identityDb, [uid, env.STUDY_ID]);
  const found = identity && (await read(identity));
  if (identity && found?.session && found.operation) {
    checkReplay(found.operation, requestHash);
    return answer(identity, found.session, true);
  }

  const { perUidPerHour, perAddressPerHour } = env.STUDY_RATE_SESSION_CREATE;
  const keys = { studyId: env.STUDY_ID, uid, address: input.address, now: deps.now() };
  // An identity without a session was counted when it was made: finishing it through an outage costs nothing more.
  const counted = !identity || Boolean(found?.session);
  if (counted) await consumeRate(db, 'STUDY_SESSION_CREATE', { perUid: perUidPerHour, perAddress: perAddressPerHour }, keys);
  if (found?.session) checkReplay(found.operation, requestHash);

  let content: StudyBundle;
  try {
    content = await checkRequest(deps, body);
    identity ??= await createIdentity(deps, input);
  } catch (error) {
    // Not the person's doing (KMS or a database is down), so it must not lock them out for the hour.
    if (counted && !(error instanceof StudyError)) await refundRate(db, 'STUDY_SESSION_CREATE', keys).catch(() => {});
    throw error;
  }
  const { sessionId } = identity;
  const consent = await consentRecords.get(identityDb, [sessionId, 'A']);
  if (!consent) throw new StudyError('INTERNAL', 'Something went wrong. Please try again.');

  const now = deps.now();
  const createdAt = now.toISOString();
  const eventId = newId('ssv');
  const result = await runStudyTx(db, async (tx) => {
    const existing = await sessions.get(db, [sessionId], tx);
    if (existing) {
      checkReplay(await operations.get(db, [sessionId, idempotencyKey], tx), requestHash);
      return { session: existing, replay: true };
    }
    const session = newSession(content, sessionId, consent, createdAt);
    sessions.create(tx, db, [sessionId], session);
    serverEvents.create(tx, db, [sessionId, eventId], {
      eventId,
      sessionId,
      attemptId: null,
      eventType: 'SESSION_CREATED',
      serverSequence: session.serverSequence,
      stateVersion: session.stateVersion,
      status: session.status,
      stage: session.stage,
      attemptPhase: null,
      attemptOutcome: null,
      endReason: null,
      assignmentId: null,
      commitId: null,
      clientActionTime: null,
      committedAt: createdAt,
    });
    operations.create(tx, db, [sessionId, idempotencyKey], {
      route: 'createSession',
      requestHash,
      stateVersionAfter: session.stateVersion,
      createdAt,
      expireAt: new Date(now.getTime() + env.STUDY_OPERATION_TTL_DAYS * DAY_MS).toISOString(),
    });
    return { session, replay: false };
  });
  return answer(identity, result.session, result.replay);
}
