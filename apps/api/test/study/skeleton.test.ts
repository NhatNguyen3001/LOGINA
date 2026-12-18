import { loadStudyTestEnv, signUpStudyUser, studyLiveConfig } from '@logina/test-utils';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildServerApp } from '../../src/boot.js';
import { createStudyApp, type StudyAppDeps } from '../../src/study/app.js';
import { loadStudyEnv } from '../../src/study/config.js';
import { StudyError } from '../../src/study/errors.js';
import { cryptoRng } from '../../src/study/rng.js';

const SECRET = Buffer.alloc(32, 7).toString('base64');
const ENV = {
  STUDY_PROJECT_ID: 'logina-research',
  STUDY_DATABASE_ID: 'study-test',
  STUDY_IDENTITY_DATABASE_ID: 'study-identity-test',
  STUDY_ID: 'logina-study',
  STUDY_ACTIVE_VERSION: 'synthetic-2026-12-v1',
  STUDY_CONTENT_BUCKET: 'logina-research-test',
  STUDY_CODE_HMAC_SECRET: SECRET,
  STUDY_CODE_KMS_KEY: 'projects/logina-research/locations/asia-southeast1/keyRings/study/cryptoKeys/study-code-key',
};
const without = (name: keyof typeof ENV) => Object.fromEntries(Object.entries(ENV).filter(([key]) => key !== name));

describe('loadStudyEnv', () => {
  it('B-01.1 loadStudyEnv throws naming STUDY_PROJECT_ID when it is missing', () => {
    expect(() => loadStudyEnv(without('STUDY_PROJECT_ID'))).toThrow(/STUDY_PROJECT_ID/);
  });

  it('B-01.1 loadStudyEnv has no default for any resource or secret', () => {
    for (const name of Object.keys(ENV) as (keyof typeof ENV)[]) {
      expect(() => loadStudyEnv(without(name)), name).toThrow(new RegExp(name));
    }
  });

  it('B-01.1 loadStudyEnv fills the DEFAULTS values with the gates closed', () => {
    expect(loadStudyEnv(ENV)).toMatchObject({
      STUDY_COLLECTION_ENABLED: false,
      STUDY_ALLOW_SYNTHETIC: false,
      STUDY_EVENTS_PER_ATTEMPT_MAX: 500,
      STUDY_EVENTS_PER_SESSION_MAX: 10_000,
      STUDY_LATE_EVENT_WINDOW_S: 3600,
      STUDY_MAX_BODY_BYTES: 262_144,
      STUDY_RATE_SESSION_CREATE: { perUidPerHour: 5, perAddressPerHour: 30 },
      STUDY_RATE_EVENTS: 120,
      STUDY_ASSET_URL_TTL_S: 900,
      STUDY_OPERATION_TTL_DAYS: 7,
      BUILD_SHA: 'dev',
      TRUSTED_PROXY_HOPS: 1,
    });
    expect(loadStudyEnv(ENV).STUDY_CODE_HMAC_SECRET).toEqual(Buffer.alloc(32, 7));
  });

  it('B-01.1 loadStudyEnv refuses a malformed value without printing secrets', () => {
    const short = Buffer.from('too short').toString('base64');
    let message = '';
    try {
      loadStudyEnv({ ...ENV, STUDY_CODE_HMAC_SECRET: short, STUDY_RATE_SESSION_CREATE: '5', STUDY_COLLECTION_ENABLED: 'yes' });
    } catch (error) {
      message = (error as Error).message;
    }
    for (const name of ['STUDY_CODE_HMAC_SECRET', 'STUDY_RATE_SESSION_CREATE', 'STUDY_COLLECTION_ENABLED']) expect(message).toContain(name);
    expect(message).not.toContain(short);
  });

  it('B-01.2 loadStudyEnv refuses logina-dev', () => {
    expect(() => loadStudyEnv({ ...ENV, STUDY_PROJECT_ID: 'logina-dev' })).toThrow(/STUDY_PROJECT_ID/);
  });

  it('B-01.3 loadStudyEnv ignores GCP_PROJECT_ID, NO_SIGN_IN, RESEARCH_ENABLED and PARTICIPANT_TYPE', () => {
    const hackathon = { GCP_PROJECT_ID: 'logina-dev', NO_SIGN_IN: 'true', RESEARCH_ENABLED: 'true', PARTICIPANT_TYPE: 'judge' };
    expect(loadStudyEnv({ ...ENV, ...hackathon })).toEqual(loadStudyEnv(ENV));
    expect(() => loadStudyEnv({ ...without('STUDY_PROJECT_ID'), ...hackathon })).toThrow(/STUDY_PROJECT_ID/);
  });
});

type Log = StudyAppDeps['log'];
const anonymous = (provider = 'anonymous') => ({ uid: 'u', firebase: { sign_in_provider: provider } }) as unknown as DecodedIdToken;

/** The app under test plus probe routes; B-01 mounts no study route of its own. No test here reaches Firestore. */
function study(overrides: Partial<StudyAppDeps> = {}) {
  const app = createStudyApp({
    env: loadStudyEnv(ENV),
    db: {} as Firestore,
    identityDb: {} as Firestore,
    verifyToken: async () => anonymous(),
    signUrl: async (objectName) => `fake-signed://${objectName}`,
    rng: cryptoRng,
    now: () => new Date(),
    log: () => {},
    ...overrides,
  });
  app.get('/api/v1/study/probe', (c) => c.json({ uid: c.var.uid }));
  app.post('/api/v1/study/probe', (c) => c.json({ uid: c.var.uid }));
  return app;
}
const bearer = { headers: { Authorization: 'Bearer token' } };

describe('study app skeleton', () => {
  let admin: App | undefined;
  afterAll(async () => {
    if (admin) await deleteApp(admin);
  });

  it('B-01.4 study app answers /api/v1/health, and /api/v1/lessons and /api/v1/me answer 404 without an Authorization header', async () => {
    const app = study();
    const health = await app.request('/api/v1/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });
    expect(health.headers.get('Cache-Control')).toBe('private, no-store');
    expect(health.headers.get('X-Request-Id')).toBeTruthy();
    for (const path of ['/api/v1/lessons', '/api/v1/me']) {
      const res = await app.request(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    }
  });

  it('B-01.4 study app rejects a query string', async () => {
    const res = await study().request('/api/v1/health?debug=1');
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'UNKNOWN_QUERY', retryable: false });
  });

  it('B-01.5 an anonymous token from signUpStudyUser() reaches the handler', async () => {
    loadStudyTestEnv();
    const { projectId } = studyLiveConfig();
    admin = initializeApp({ projectId }, 'study-skeleton-test');
    const verifyToken = vi.fn<StudyAppDeps['verifyToken']>((token) => getAuth(admin).verifyIdToken(token, false));
    const user = await signUpStudyUser();
    const res = await study({ verifyToken }).request('/api/v1/study/probe', { headers: { Authorization: `Bearer ${user.idToken}` } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ uid: user.uid });
    expect(verifyToken).toHaveBeenCalledWith(user.idToken, false);
  });

  it('B-01.5 a missing, rejected or password-provider token is 401', async () => {
    const cases: [Partial<StudyAppDeps>, RequestInit][] = [
      [{}, {}],
      [{ verifyToken: async () => anonymous('password') }, bearer],
      [{ verifyToken: async () => Promise.reject(new Error('bad token')) }, bearer],
    ];
    for (const [overrides, init] of cases) {
      const res = await study(overrides).request('/api/v1/study/probe', init);
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
    }
  });

  it('B-01.5 a POST asks verifyToken for checkRevoked', async () => {
    const verifyToken = vi.fn<StudyAppDeps['verifyToken']>(async () => anonymous());
    await study({ verifyToken }).request('/api/v1/study/probe', { method: 'POST', ...bearer });
    expect(verifyToken).toHaveBeenCalledWith('token', true);
  });

  it('B-01.6 errors have the study body shape and no stack', async () => {
    const log = vi.fn<Log>();
    const app = study({ log });
    app.get('/api/v1/study/stale', () => {
      throw new StudyError('VERSION_CONFLICT', 409, 'A newer version exists.', { currentStateVersion: 4, affectedRefs: ['x'] });
    });
    app.get('/api/v1/study/boom', () => {
      throw new Error('secret answer text');
    });

    const stale = await app.request('/api/v1/study/stale', bearer);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ code: 'VERSION_CONFLICT', message: 'A newer version exists.', affectedRefs: ['x'], retryable: false, currentStateVersion: 4 });

    const boom = await app.request('/api/v1/study/boom', bearer);
    expect(boom.status).toBe(500);
    expect(await boom.json()).toEqual({ code: 'INTERNAL', message: 'Something went wrong. Please try again.', retryable: true });
    expect(boom.headers.get('Cache-Control')).toBe('private, no-store');

    expect(log.mock.calls.map(([entry]) => entry)).toEqual([
      { requestId: stale.headers.get('X-Request-Id'), route: '/api/v1/study/stale', code: 'VERSION_CONFLICT', durationMs: expect.any(Number) },
      { requestId: boom.headers.get('X-Request-Id'), route: '/api/v1/study/boom', code: 'INTERNAL', durationMs: expect.any(Number) },
    ]);
  });

  it('B-01.6 StudyError is retryable by default from status 500 up', () => {
    expect(new StudyError('TEMPORARY_UNAVAILABLE', 503, 'x').retryable).toBe(true);
    expect(new StudyError('SESSION_ENDED', 410, 'x').retryable).toBe(false);
  });
});

describe('buildServerApp', () => {
  const factories = { education: vi.fn(() => ({ fetch: () => new Response('education') })), study: vi.fn(() => ({ fetch: () => new Response('study') })) };
  const served = async (env: Record<string, string>) => (await buildServerApp(env, factories).fetch(new Request('http://x/'))).text();

  it('B-01.9 buildServerApp picks the education app without APP_MODE, the study app with APP_MODE=study, and throws on any other value', async () => {
    expect(await served({})).toBe('education');
    expect(await served({ APP_MODE: 'study' })).toBe('study');
    for (const mode of ['Study', 'education', '']) expect(() => buildServerApp({ APP_MODE: mode }, factories), mode).toThrow(/APP_MODE/);
    expect(factories.education).toHaveBeenCalledTimes(1);
    expect(factories.study).toHaveBeenCalledTimes(1);
  });
});
