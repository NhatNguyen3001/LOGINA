import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CodeRes, CreateSessionRes, ParticipantCode, SessionRes } from '@logina/contracts/study';
import { StudyBundle } from '@logina/contracts/study/internal';
import {
  challenges,
  consentRecords,
  participantCodes,
  paths,
  questions,
  runStudyTx,
  sessionIdentities,
  sessions,
  studies,
  versions,
} from '@logina/db/study';
import { studyFirestore, studyLiveConfig, uniqueStudyId } from '@logina/test-utils';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createStudyApp, type StudyAppDeps } from '../../src/study/app.js';
import { kmsCodeCipher, type CodeCipher } from '../../src/study/code-cipher.js';
import { codeHmac, generateCode, normaliseCode } from '../../src/study/codes.js';
import { collectionIsOpen } from '../../src/study/services/collection.js';
import { loadStudyEnv } from '../../src/study/config.js';
import { contentHashOf } from '../../src/study/content-cache.js';
import { rateLimitScopes } from '../../src/study/middleware/rate-limit.js';
import { cryptoRng } from '../../src/study/rng.js';

const NOW = new Date('2026-12-14T08:00:00.000Z');
const HMAC_KEY = Buffer.alloc(32, 3);
const fixture = StudyBundle.parse(
  JSON.parse(readFileSync(new URL('../../../../tools/study/fixtures/study.synthetic.json', import.meta.url), 'utf8')),
);
const VERSION = fixture.config.version;
const FORM_A = fixture.texts.formA;

/** Reversible and recognisably not the plain code; the real cipher has its own test. */
const memoryCipher: CodeCipher = {
  encrypt: async (plain) => ({ ciphertext: Buffer.from(plain).reverse().toString('base64'), keyVersion: 'memory/1' }),
  decrypt: async (ciphertext) => Buffer.from(ciphertext, 'base64').reverse().toString(),
};

const studyIds: string[] = [];
const uids: string[] = [];
const limitKeys: { studyId: string; uid: string; address?: string }[] = [];
let studyId: string;

async function seedStudy(): Promise<string> {
  const { db } = studyFirestore();
  const id = uniqueStudyId();
  studyIds.push(id);
  const bundle = { ...fixture, config: { ...fixture.config, studyId: id } };
  await runStudyTx(db, async (tx) => {
    versions.create(tx, db, [id, VERSION], {
      config: bundle.config,
      texts: bundle.texts,
      questionIds: bundle.questions.map((q) => q.questionId),
      challengeIds: bundle.challenges.map((c) => c.challengeId),
      contentHash: contentHashOf(bundle),
      isSynthetic: true,
      status: 'DRAFT',
      importedAt: NOW.toISOString(),
      importedBy: 'test',
    });
    for (const q of bundle.questions) questions.create(tx, db, [id, VERSION, q.questionId], q);
    for (const c of bundle.challenges) challenges.create(tx, db, [id, VERSION, c.challengeId], c);
  });
  return id;
}

function makeApp(overrides: Partial<StudyAppDeps> = {}, envOverrides: Record<string, string> = {}) {
  const { db, identityDb } = studyFirestore();
  const study = envOverrides.STUDY_ID ?? studyId;
  const logs: unknown[] = [];
  const app = createStudyApp({
    env: loadStudyEnv({
      STUDY_PROJECT_ID: 'logina-research',
      STUDY_DATABASE_ID: 'study-test',
      STUDY_IDENTITY_DATABASE_ID: 'study-identity-test',
      STUDY_ID: study,
      STUDY_ACTIVE_VERSION: VERSION,
      STUDY_CONTENT_BUCKET: 'logina-research-test',
      STUDY_CODE_KMS_KEY: 'test-key',
      STUDY_CODE_HMAC_SECRET: HMAC_KEY.toString('base64'),
      STUDY_ALLOW_SYNTHETIC: 'true',
      ...envOverrides,
    }),
    db,
    identityDb,
    // The token of these tests is the UID itself.
    verifyToken: async (uid) => ({ uid, firebase: { sign_in_provider: 'anonymous' } }) as unknown as DecodedIdToken,
    signUrl: async (object) => `fake-signed://${object}`,
    cipher: memoryCipher,
    rng: cryptoRng,
    now: () => NOW,
    log: (entry) => logs.push(entry),
    ...overrides,
  });
  return { app, logs, study };
}

type App = ReturnType<typeof makeApp>;

const newUid = (studyIdOfUid = studyId): string => {
  const uid = `uid-${randomUUID()}`;
  uids.push(uid);
  limitKeys.push({ studyId: studyIdOfUid, uid });
  return uid;
};

const request = (study: string, changes: Record<string, unknown> = {}) => ({
  studyId: study,
  studyVersion: VERSION,
  informationVersion: fixture.config.versions.information,
  eligibility: { isAdult: true, isUniversityStudent: true },
  consent: {
    consentVersion: FORM_A.version,
    decision: 'ACCEPTED',
    acknowledgements: Object.fromEntries(FORM_A.statements.map((s) => [s.id, true])),
  },
  ...changes,
});

const create = ({ app, study }: App, uid: string, body: unknown = request(study), key: string = randomUUID(), headers: Record<string, string> = {}) =>
  app.request('/api/v1/study/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${uid}`, 'Content-Type': 'application/json', 'Idempotency-Key': key, ...headers },
    body: JSON.stringify(body),
  });

const get = ({ app }: App, path: string, uid?: string) =>
  app.request(`/api/v1/study${path}`, uid ? { headers: { Authorization: `Bearer ${uid}` } } : {});

const identityOf = async (uid: string, study = studyId) => {
  const { identityDb } = studyFirestore();
  return sessionIdentities.get(identityDb, [uid, study]);
};

const sessionsOf = async (study = studyId) => {
  const { db } = studyFirestore();
  return (await db.collection('studySessions').where('studyId', '==', study).get()).docs;
};

beforeAll(async () => {
  studyId = await seedStudy();
}, 60_000);

afterAll(async () => {
  const { db, identityDb } = studyFirestore();
  for (const study of studyIds) {
    for (const doc of await sessionsOf(study)) await db.recursiveDelete(doc.ref);
    for (const uid of uids) {
      const identity = await identityOf(uid, study);
      if (!identity) continue;
      await participantCodes.ref(identityDb, identity.codeHmac).delete();
      await consentRecords.ref(identityDb, identity.sessionId, 'A').delete();
      await sessionIdentities.ref(identityDb, uid, study).delete();
    }
    await db.recursiveDelete(studies.ref(db, study));
  }
  for (const { studyId: study, uid, address } of limitKeys) {
    for (const scope of rateLimitScopes('STUDY_SESSION_CREATE', { studyId: study, uid, address, now: NOW })) {
      await db.doc(paths.rateLimit(scope)).delete();
    }
  }
}, 120_000);

describe('POST /sessions', () => {
  it('B-04.1 ineligible answers 403 and writes nothing in either database', async () => {
    const api = makeApp();
    const uid = newUid();
    const before = (await sessionsOf()).length;
    const { db, identityDb } = studyFirestore();
    const writes = [vi.spyOn(db, 'runTransaction'), vi.spyOn(identityDb, 'runTransaction')];
    for (const eligibility of [
      { isAdult: false, isUniversityStudent: true },
      { isAdult: true, isUniversityStudent: false },
    ]) {
      const res = await create(api, uid, request(api.study, { eligibility }));
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: 'NOT_ELIGIBLE' });
    }
    for (const spy of writes) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
    expect(await identityOf(uid)).toBeNull();
    expect((await sessionsOf()).length).toBe(before);
  });

  it('B-04.2 eligible plus Form A creates CREATED / INSTRUCTIONS, stateVersion 1, identity, code and consent A', async () => {
    const api = makeApp();
    const uid = newUid();
    const res = await create(api, uid);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    const { session, participantCode } = CreateSessionRes.parse(await res.json());
    expect(session).toMatchObject({
      studyId,
      studyVersion: VERSION,
      status: 'CREATED',
      stage: 'INSTRUCTIONS',
      stateVersion: 1,
      access: 'OPEN',
      formB: 'PENDING',
      totalQuestions: 6,
      startedAt: null,
      expiresAt: null,
      serverNow: NOW.toISOString(),
    });

    const { db, identityDb } = studyFirestore();
    const identity = (await identityOf(uid))!;
    expect(identity).toMatchObject({ uid, studyId, sessionId: session.sessionId, kmsKeyVersion: 'memory/1' });
    expect(identity.codeCiphertext).not.toContain(participantCode);
    expect(await participantCodes.get(identityDb, [identity.codeHmac])).toMatchObject({ sessionId: session.sessionId, withdrawnAt: null });
    expect(await consentRecords.get(identityDb, [session.sessionId, 'A'])).toMatchObject({
      form: 'A',
      version: FORM_A.version,
      decision: 'ACCEPTED',
    });
    const stored = await sessions.get(db, [session.sessionId]);
    expect(stored).toMatchObject({ serverSequence: 1, isSynthetic: true, pins: { formAVersion: FORM_A.version } });
    const events = await db.collection(`${paths.session(session.sessionId)}/serverEvents`).get();
    expect(events.docs.map((d) => d.data().eventType)).toEqual(['SESSION_CREATED']);
    // The session database never holds the UID or the code.
    expect(JSON.stringify([stored, events.docs.map((d) => d.data())])).not.toContain(uid);
    expect(JSON.stringify(stored)).not.toContain(participantCode);
  });

  it('B-04.3 the returned code has a valid check character and its HMAC finds the session', async () => {
    const api = makeApp();
    const { session, participantCode } = CreateSessionRes.parse(await (await create(api, newUid())).json());
    expect(ParticipantCode.parse(participantCode)).toBe(participantCode);
    expect(normaliseCode(participantCode)).toBe(participantCode);
    const found = await participantCodes.get(studyFirestore().identityDb, [codeHmac(participantCode, HMAC_KEY)]);
    expect(found?.sessionId).toBe(session.sessionId);
  });

  it('B-04.4 the same idempotency key replays the same session and code', async () => {
    const api = makeApp();
    const uid = newUid();
    const key = randomUUID();
    const first = CreateSessionRes.parse(await (await create(api, uid, request(api.study), key)).json());
    const replay = await create(api, uid, request(api.study), key);
    expect(replay.status).toBe(200);
    expect(replay.headers.get('Idempotent-Replay')).toBe('true');
    expect(CreateSessionRes.parse(await replay.json())).toEqual(first);

    const other = await create(api, uid, request(api.study, { eligibility: { isAdult: true, isUniversityStudent: true }, informationVersion: 'other' }), key);
    expect(other.status).toBe(422);
    expect(await other.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('B-04.5 a second session for the same uid answers 409 ALREADY_EXISTS', async () => {
    const api = makeApp();
    const uid = newUid();
    expect((await create(api, uid)).status).toBe(200);
    const second = await create(api, uid);
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ code: 'ALREADY_EXISTS' });
  });

  it('B-04.6 a code collision regenerates the code', async () => {
    const { identityDb } = studyFirestore();
    // The generator is the injected rng: the first ten draws spell a code that is already taken.
    const digits = Array.from({ length: 10 }, () => cryptoRng.randomInt(32));
    let next = 0;
    const taken = generateCode({ randomInt: () => digits[next++]! });
    next = 0;
    const takenRef = participantCodes.ref(identityDb, codeHmac(taken, HMAC_KEY));
    await runStudyTx(identityDb, async (tx) => {
      participantCodes.create(tx, identityDb, [codeHmac(taken, HMAC_KEY)], {
        sessionId: 'sse_00000000000000000000000000',
        studyId,
        createdAt: NOW.toISOString(),
        withdrawnAt: null,
      });
    });
    const api = makeApp({ rng: { randomInt: (max) => (next < digits.length ? digits[next++]! : cryptoRng.randomInt(max)) } });
    const uid = newUid();
    try {
      const res = await create(api, uid);
      expect(res.status).toBe(200);
      const { participantCode } = CreateSessionRes.parse(await res.json());
      expect(participantCode).not.toBe(taken);
      expect((await identityOf(uid))!.codeHmac).toBe(codeHmac(participantCode, HMAC_KEY));
    } finally {
      await takenRef.delete();
    }
  });

  it('B-04.6 gives up with 500 after three collisions and writes no identity', async () => {
    const { identityDb } = studyFirestore();
    const code = generateCode({ randomInt: () => 1 });
    const ref = participantCodes.ref(identityDb, codeHmac(code, HMAC_KEY));
    await ref.set({ sessionId: 'sse_00000000000000000000000000', studyId, createdAt: NOW, withdrawnAt: null });
    const api = makeApp({ rng: { randomInt: () => 1 } });
    const uid = newUid();
    try {
      const res = await create(api, uid);
      expect(res.status).toBe(500);
      expect(await res.json()).toMatchObject({ code: 'INTERNAL' });
      expect(await identityOf(uid)).toBeNull();
    } finally {
      await ref.delete();
    }
  });

  it('B-04.7 a failure after the identity write is completed by the retry', async () => {
    const api = makeApp();
    const uid = newUid();
    const key = randomUUID();
    const { db, identityDb } = studyFirestore();
    // The first transaction on the study database is the rate limit, the second the session.
    const original = db.runTransaction.bind(db);
    const spy = vi
      .spyOn(db, 'runTransaction')
      .mockImplementationOnce(original)
      .mockImplementationOnce(async () => {
        throw new Error('study database down');
      });
    const failed = await create(api, uid, request(api.study), key);
    spy.mockRestore();
    expect(failed.status).toBe(500);
    const identity = (await identityOf(uid))!;
    expect(await sessions.get(db, [identity.sessionId])).toBeNull();
    expect((await get(api, '/session', uid)).status).toBe(404);

    const retry = await create(api, uid, request(api.study), key);
    expect(retry.status).toBe(200);
    const { session, participantCode } = CreateSessionRes.parse(await retry.json());
    expect(session.sessionId).toBe(identity.sessionId);
    expect(codeHmac(participantCode, HMAC_KEY)).toBe(identity.codeHmac);
    expect(await consentRecords.get(identityDb, [session.sessionId, 'A'])).not.toBeNull();
  });

  it('B-04.8 collection closed: real study 403, synthetic allowed only with STUDY_ALLOW_SYNTHETIC', async () => {
    const closed = makeApp({}, { STUDY_ALLOW_SYNTHETIC: 'false' });
    const uid = newUid();
    const res = await create(closed, uid);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'COLLECTION_CLOSED' });
    expect(await identityOf(uid)).toBeNull();

    // The real-study rows of APP-FLOW section 3, without ever turning collection on.
    const open = { enabled: true, controlOpen: true, synthetic: false, allowSynthetic: false };
    expect(collectionIsOpen(open)).toBe(true);
    expect(collectionIsOpen({ ...open, enabled: false })).toBe(false);
    expect(collectionIsOpen({ ...open, controlOpen: false })).toBe(false);
    expect(collectionIsOpen({ ...open, enabled: false, allowSynthetic: true })).toBe(false);
    expect(collectionIsOpen({ ...open, enabled: false, synthetic: true, allowSynthetic: true })).toBe(true);
  });

  it('B-04.9 an old Form A version answers 400 INVALID_CONSENT_VERSION', async () => {
    const api = makeApp();
    const uid = newUid();
    const body = request(api.study);
    for (const changed of [
      { ...body, consent: { ...body.consent, consentVersion: 'form-a-old' } },
      { ...body, informationVersion: 'info-old' },
      { ...body, studyVersion: 'version-old' },
    ]) {
      const res = await create(api, uid, changed);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'INVALID_CONSENT_VERSION' });
    }
    expect(await identityOf(uid)).toBeNull();
  });

  it('B-04.9 a missing required acknowledgement is CONSENT_REQUIRED, an unknown one VALIDATION_FAILED', async () => {
    const api = makeApp();
    const uid = newUid();
    const body = request(api.study);
    const none = await create(api, uid, { ...body, consent: { ...body.consent, acknowledgements: {} } });
    expect([none.status, ((await none.json()) as { code: string }).code]).toEqual([403, 'CONSENT_REQUIRED']);
    const extra = { ...body.consent.acknowledgements, 'not-a-statement': true };
    const unknown = await create(api, uid, { ...body, consent: { ...body.consent, acknowledgements: extra } });
    expect(unknown.status).toBe(400);
    expect(await identityOf(uid)).toBeNull();
  });

  it('B-04.9 refuses a body outside the schema, a missing key and an oversized body', async () => {
    const api = makeApp({}, { STUDY_MAX_BODY_BYTES: '2000' });
    const uid = newUid();
    const invalid = await create(api, uid, { ...request(api.study), extra: true });
    expect([invalid.status, ((await invalid.json()) as { code: string }).code]).toEqual([400, 'VALIDATION_FAILED']);
    const keyless = await create(api, uid, request(api.study), '');
    expect([keyless.status, ((await keyless.json()) as { code: string }).code]).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
    const large = await create(api, uid, { padding: 'x'.repeat(3000) });
    expect([large.status, ((await large.json()) as { code: string }).code]).toEqual([413, 'PAYLOAD_TOO_LARGE']);
    expect(await identityOf(uid)).toBeNull();
  });

  it('B-04.11 the sixth session creation from one uid in an hour answers 429', async () => {
    const api = makeApp();
    const uid = newUid();
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await create(api, uid)).status);
    expect(statuses).toEqual([200, 409, 409, 409, 409]);
    const sixth = await create(api, uid);
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get('Retry-After')).toBe('3600');
    expect(await sixth.json()).toEqual({
      code: 'RATE_LIMITED',
      action: 'STUDY_SESSION_CREATE',
      retryAfterSeconds: 3600,
      resetsAt: '2026-12-14T09:00:00.000Z',
    });
  }, 60_000);

  it('B-04.11 one address is limited across uids', async () => {
    const api = makeApp({}, { STUDY_RATE_SESSION_CREATE: '5,2' });
    const address = '203.0.113.7';
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const uid = newUid();
      limitKeys.push({ studyId, uid, address });
      statuses.push((await create(api, uid, request(api.study), randomUUID(), { 'x-forwarded-for': address })).status);
    }
    expect(statuses).toEqual([200, 200, 429]);
  }, 60_000);
});

describe('GET /session and GET /session/code', () => {
  it('B-04.10 GET /session never contains the code; GET /session/code does', async () => {
    const api = makeApp();
    const uid = newUid();
    const created = CreateSessionRes.parse(await (await create(api, uid)).json());
    const session = await get(api, '/session', uid);
    expect(session.status).toBe(200);
    const text = await session.text();
    expect(SessionRes.parse(JSON.parse(text)).session).toEqual(created.session);
    expect(text).not.toContain(created.participantCode);
    const code = await get(api, '/session/code', uid);
    expect(CodeRes.parse(await code.json())).toEqual({ participantCode: created.participantCode });
  });

  it('B-04.10 a uid without a session answers 404, and a blocked session keeps its code back', async () => {
    const api = makeApp();
    const stranger = newUid();
    for (const path of ['/session', '/session/code']) {
      const res = await get(api, path, stranger);
      expect([res.status, ((await res.json()) as { code: string }).code]).toEqual([404, 'SESSION_NOT_FOUND']);
    }
    const uid = newUid();
    const { session } = CreateSessionRes.parse(await (await create(api, uid)).json());
    await sessions.ref(studyFirestore().db, session.sessionId).update({ dataUseGate: 'BLOCKED' });
    expect(SessionRes.parse(await (await get(api, '/session', uid)).json()).session.access).toBe('BLOCKED');
    const code = await get(api, '/session/code', uid);
    expect([code.status, ((await code.json()) as { code: string }).code]).toEqual([403, 'SESSION_BLOCKED']);
  });
});

describe('public routes and secrets', () => {
  it('B-04.12 public routes answer without a token', async () => {
    const api = makeApp();
    const information = await get(api, '/information');
    expect(information.status).toBe(200);
    expect(await information.json()).toMatchObject({
      studyId,
      studyVersion: VERSION,
      informationVersion: fixture.config.versions.information,
      maxMinutes: 180,
      locale: 'vi',
      collectionOpen: true,
    });
    const forms = await get(api, '/consent/forms');
    expect(await forms.json()).toEqual({ formA: FORM_A, formB: fixture.texts.formB });
    const about = await get(api, '/about');
    expect(await about.json()).toMatchObject({ aboutVersion: fixture.config.versions.about, contact: fixture.config.contact });
    const closed = await get(makeApp({}, { STUDY_ALLOW_SYNTHETIC: 'false' }), '/information');
    expect(await closed.json()).toMatchObject({ collectionOpen: false });
    expect((await get(api, '/session')).status).toBe(401);
  });

  it('B-04.13 the code and uid never appear in captured logs', async () => {
    const api = makeApp();
    const uid = newUid();
    const consoles = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const { participantCode } = CreateSessionRes.parse(await (await create(api, uid)).json());
    await create(api, uid);
    await get(api, '/session/code', uid);
    // A failure that carries both in its message must still log neither.
    const broken = makeApp({
      cipher: {
        ...memoryCipher,
        decrypt: async () => {
          throw new Error(`cannot decrypt ${participantCode} of ${uid}`);
        },
      },
    });
    const res = await get(broken, '/session/code', uid);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(participantCode);
    const captured = JSON.stringify([api.logs, broken.logs, consoles.flatMap((spy) => spy.mock.calls.map(String))]);
    consoles.forEach((spy) => spy.mockRestore());
    expect(broken.logs).toHaveLength(1);
    expect(captured).not.toContain(participantCode);
    expect(captured).not.toContain(uid);
  });

  it('B-04.3 the KMS cipher encrypts with the test key and reads its own ciphertext back', async () => {
    const cipher = kmsCodeCipher(studyLiveConfig().kmsKey);
    const code = generateCode(cryptoRng);
    const { ciphertext, keyVersion } = await cipher.encrypt(code);
    expect(keyVersion).toContain('/cryptoKeyVersions/');
    expect(Buffer.from(ciphertext, 'base64').toString('latin1')).not.toContain(code);
    expect(await cipher.decrypt(ciphertext)).toBe(code);
  }, 60_000);
});
