import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CreateSessionRes } from '@logina/contracts/study';
import { StudyBundle } from '@logina/contracts/study/internal';
import {
  challenges,
  consentRecords,
  participantCodes,
  paths,
  questions,
  runStudyTx,
  sessionIdentities,
  studies,
  versions,
} from '@logina/db/study';
import { studyFirestore, uniqueStudyId } from '@logina/test-utils';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { afterAll, beforeAll } from 'vitest';
import { createStudyApp, type StudyAppDeps } from '../../src/study/app.js';
import type { CodeCipher } from '../../src/study/code-cipher.js';
import { loadStudyEnv } from '../../src/study/config.js';
import { contentHashOf } from '../../src/study/content-cache.js';
import { rateLimitScopes } from '../../src/study/middleware/rate-limit.js';
import { cryptoRng } from '../../src/study/rng.js';

export const NOW = new Date('2026-12-14T08:00:00.000Z');
export const HMAC_KEY = Buffer.alloc(32, 3);
export const fixture = StudyBundle.parse(
  JSON.parse(readFileSync(new URL('../../../../tools/study/fixtures/study.synthetic.json', import.meta.url), 'utf8')),
);
export const VERSION = fixture.config.version;
export const FORM_A = fixture.texts.formA;

/** Reversible and recognisably not the plain code; the real cipher has its own test. */
export const memoryCipher: CodeCipher = {
  encrypt: async (plain) => ({ ciphertext: Buffer.from(plain).reverse().toString('base64'), keyVersion: 'memory/1' }),
  decrypt: async (ciphertext) => Buffer.from(ciphertext, 'base64').reverse().toString(),
};

/**
 * One synthetic study per test file, imported under its own study ID, with every participant the
 * file creates deleted afterwards. Call it at the top of a test file, before its own hooks.
 */
export function studyHarness() {
  const studyIds: string[] = [];
  const uids: string[] = [];
  const limitKeys: { studyId: string; uid: string; address?: string }[] = [];
  /** Instants at which a test's requests were counted, so their counters can be removed. */
  const limitTimes = new Set([NOW.getTime()]);
  let studyId = '';

  /** `change` alters the content of an extra study, for cases the fixture does not have. */
  async function seedStudy(change: (bundle: StudyBundle) => StudyBundle = (b) => b): Promise<string> {
    const { db } = studyFirestore();
    const id = uniqueStudyId();
    studyIds.push(id);
    const bundle = change({ ...fixture, config: { ...fixture.config, studyId: id } });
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

  const newUid = (study = studyId): string => {
    const uid = `uid-${randomUUID()}`;
    uids.push(uid);
    limitKeys.push({ studyId: study, uid });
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

  const send = ({ app }: App, method: 'POST' | 'PATCH', path: string, uid: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(`/api/v1/study${path}`, {
      method,
      headers: { Authorization: `Bearer ${uid}`, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  const create = (api: App, uid: string, body: unknown = request(api.study), key: string = randomUUID(), headers: Record<string, string> = {}) =>
    send(api, 'POST', '/sessions', uid, body, { 'Idempotency-Key': key, ...headers });

  const get = ({ app }: App, path: string, uid?: string) =>
    app.request(`/api/v1/study${path}`, uid ? { headers: { Authorization: `Bearer ${uid}` } } : {});

  /** A new participant with a CREATED session. */
  const newSession = async (api: App) => {
    const uid = newUid(api.study);
    const res = await create(api, uid);
    return { uid, ...CreateSessionRes.parse(await res.json()) };
  };

  const identityOf = (uid: string, study = studyId) => sessionIdentities.get(studyFirestore().identityDb, [uid, study]);

  const sessionsOf = async (study = studyId) =>
    (await studyFirestore().db.collection('studySessions').where('studyId', '==', study).get()).docs;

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
        await consentRecords.ref(identityDb, identity.sessionId, 'B').delete();
        await sessionIdentities.ref(identityDb, uid, study).delete();
      }
      await db.recursiveDelete(studies.ref(db, study));
    }
    for (const { studyId: study, uid, address } of limitKeys) {
      const scopes = [...limitTimes].flatMap((time) =>
        (['STUDY_SESSION_CREATE', 'STUDY_EVENTS'] as const).flatMap((action) =>
          rateLimitScopes(action, { studyId: study, uid, address, now: new Date(time) }),
        ),
      );
      for (const scope of new Set(scopes)) await db.doc(paths.rateLimit(scope)).delete();
    }
  }, 120_000);

  return {
    get studyId() {
      return studyId;
    },
    limitKeys,
    limitTimes,
    seedStudy,
    makeApp,
    newUid,
    newSession,
    request,
    send,
    create,
    get,
    identityOf,
    sessionsOf,
  };
}
