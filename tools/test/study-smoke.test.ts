import { studyExamples } from '@logina/contracts/examples';
import { describe, expect, it } from 'vitest';
import { runStudySmoke } from '../study/smoke.js';

const BASE = 'https://study.example';
const KEY = 'test-browser-key';
const TOKEN = 'id-token-1';
const CODE = studyExamples.sessionCreated.participantCode;

type Handler = (url: URL, init: RequestInit) => Response;
interface Call {
  method: string;
  url: URL;
  headers: Headers;
  body: unknown;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', ...headers } });

const shellHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'",
  'Referrer-Policy': 'no-referrer',
};

const ended = {
  session: { ...studyExamples.expired.session, stage: 'COMPLETE', endReason: 'EXITED', stateVersion: 3 },
  eventAck: { acceptedIds: [], duplicateIds: [], rejected: [] },
};

/** A staging site that answers every smoke step as the study API would. */
function fakeSite(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const routes: Record<string, Handler> = {
    'GET /study': () => new Response('<!doctype html><div id="root"></div>', { status: 200, headers: shellHeaders }),
    'GET /api/v1/health': () => json({ ok: true }),
    'GET /api/v1/study/information': () => json(studyExamples.information),
    'GET /api/v1/study/consent/forms': () => json(studyExamples.forms),
    'POST /v1/accounts:signUp': () => json({ idToken: TOKEN, localId: 'uid-1' }),
    'POST /api/v1/study/sessions': () => json(studyExamples.sessionCreated, 201),
    'POST /api/v1/study/session/start': () => json({ session: studyExamples.taskQ1Initial.session }),
    'GET /api/v1/study/tasks/current': () => json(studyExamples.taskQ1Initial),
    'POST /api/v1/study/session/exit': () => json(ended),
    ...overrides,
  };
  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    calls.push({ method, url, headers: new Headers(init.headers), body: init.body ? JSON.parse(String(init.body)) : undefined });
    const handler = routes[`${method} ${url.pathname}`];
    return handler ? handler(url, init) : json({ code: 'NOT_FOUND', message: 'no route' }, 404);
  };
  const call = (method: string, path: string) => calls.find((c) => c.method === method && c.url.pathname === path);
  return { fetch: fetch as typeof globalThis.fetch, calls, call };
}

async function run(site: ReturnType<typeof fakeSite>, baseUrl = BASE) {
  const lines: string[] = [];
  await runStudySmoke({ baseUrl, apiKey: KEY, fetch: site.fetch, log: (line) => lines.push(line) });
  return lines;
}

describe('study smoke (L-4)', () => {
  it('L-4 smoke walks web shell, health, information, sign-up, create, start, current question and exit', async () => {
    const site = fakeSite();
    const lines = await run(site);
    expect(site.calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      'GET /study',
      'GET /api/v1/health',
      'GET /api/v1/study/information',
      'GET /api/v1/study/consent/forms',
      'POST /v1/accounts:signUp',
      'POST /api/v1/study/sessions',
      'POST /api/v1/study/session/start',
      'GET /api/v1/study/tasks/current',
      'POST /api/v1/study/session/exit',
    ]);
    expect(lines.at(-1)).toMatch(/passed/i);
  });

  it('L-4 smoke prints the stateVersion after each session step', async () => {
    const lines = await run(fakeSite());
    expect(lines.some((l) => /create.*stateVersion 1\b/i.test(l))).toBe(true);
    expect(lines.some((l) => /start.*stateVersion 2\b/i.test(l))).toBe(true);
    expect(lines.some((l) => /question.*stateVersion 2\b/i.test(l))).toBe(true);
    expect(lines.some((l) => /exit.*stateVersion 3\b/i.test(l))).toBe(true);
  });

  it('L-4 smoke never prints the participant code or the token', async () => {
    const lines = await run(fakeSite());
    for (const line of lines) {
      expect(line).not.toContain(CODE);
      expect(line).not.toContain(TOKEN);
    }
  });

  it('L-4 smoke signs up anonymously with the study key and the site as Referer', async () => {
    const site = fakeSite();
    await run(site);
    const signUp = site.call('POST', '/v1/accounts:signUp')!;
    expect(signUp.url.origin).toBe('https://identitytoolkit.googleapis.com');
    expect(signUp.url.searchParams.get('key')).toBe(KEY);
    expect(signUp.headers.get('referer')).toBe(`${BASE}/`);
  });

  it('L-4 smoke sends the token on participant routes and an Idempotency-Key on idempotent ones', async () => {
    const site = fakeSite();
    await run(site);
    for (const path of ['/api/v1/study/sessions', '/api/v1/study/session/start', '/api/v1/study/tasks/current', '/api/v1/study/session/exit']) {
      expect(site.calls.find((c) => c.url.pathname === path)!.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    }
    for (const path of ['/api/v1/study/sessions', '/api/v1/study/session/start', '/api/v1/study/session/exit']) {
      expect(site.calls.find((c) => c.url.pathname === path)!.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
    }
    expect(site.call('GET', '/api/v1/study/information')!.headers.get('authorization')).toBeNull();
  });

  it('L-4 smoke consents with the current Form A and accepts every statement', async () => {
    const site = fakeSite();
    await run(site);
    const { formA } = studyExamples.forms;
    expect(site.call('POST', '/api/v1/study/sessions')!.body).toEqual({
      studyId: studyExamples.information.studyId,
      studyVersion: studyExamples.information.studyVersion,
      informationVersion: studyExamples.information.informationVersion,
      eligibility: { isAdult: true, isUniversityStudent: true },
      consent: { consentVersion: formA.version, decision: 'ACCEPTED', acknowledgements: Object.fromEntries(formA.statements.map((s) => [s.id, true])) },
    });
  });

  it('L-4 smoke starts and exits with the stateVersion the server last returned', async () => {
    const site = fakeSite();
    await run(site);
    expect(site.call('POST', '/api/v1/study/session/start')!.body).toEqual({ baseVersion: 1, codeSavedConfirmed: true });
    const exit = site.call('POST', '/api/v1/study/session/exit')!.body as { baseVersion: number; actionTime: { lastAllocatedSequence: number }; pendingEvents: unknown[] };
    expect(exit.baseVersion).toBe(2);
    expect(exit.actionTime.lastAllocatedSequence).toBe(0);
    expect(exit.pendingEvents).toEqual([]);
  });

  it('L-4 smoke accepts a base URL with a trailing slash', async () => {
    const site = fakeSite();
    await run(site, `${BASE}/`);
    expect(site.calls[0]!.url.href).toBe(`${BASE}/study`);
  });

  it('L-4 smoke fails on an unexpected status and names the step and the error code', async () => {
    const site = fakeSite({ 'POST /api/v1/study/session/start': () => json({ code: 'COLLECTION_CLOSED', message: 'closed' }, 403) });
    await expect(run(site)).rejects.toThrow(/start.*403.*COLLECTION_CLOSED/);
  });

  it('L-4 smoke fails when a body does not match its contract', async () => {
    const site = fakeSite({ 'GET /api/v1/study/tasks/current': () => json({ ...studyExamples.taskQ1Initial, answerKey: 'B' }) });
    await expect(run(site)).rejects.toThrow(/question/i);
  });

  it('L-4 smoke fails when the session is not ACTIVE in TASK after start', async () => {
    const site = fakeSite({ 'POST /api/v1/study/session/start': () => json({ session: studyExamples.sessionCreated.session }) });
    await expect(run(site)).rejects.toThrow(/start/i);
  });

  it('L-4 smoke fails when the session has not ended after exit', async () => {
    const site = fakeSite({ 'POST /api/v1/study/session/exit': () => json({ ...ended, session: studyExamples.lockAck.session }) });
    await expect(run(site)).rejects.toThrow(/exit/i);
  });

  it('L-4 smoke fails when the web shell can be cached', async () => {
    const site = fakeSite({ 'GET /study': () => new Response('<!doctype html>', { status: 200, headers: { ...shellHeaders, 'Cache-Control': 'max-age=3600' } }) });
    await expect(run(site)).rejects.toThrow(/no-store/);
  });

  it('L-4 smoke fails when the web shell has no Content-Security-Policy or leaks the referrer', async () => {
    const noCsp = { ...shellHeaders } as Record<string, string>;
    delete noCsp['Content-Security-Policy'];
    await expect(run(fakeSite({ 'GET /study': () => new Response('', { status: 200, headers: noCsp }) }))).rejects.toThrow(/Content-Security-Policy/);
    const leaky = { ...shellHeaders, 'Referrer-Policy': 'origin' };
    await expect(run(fakeSite({ 'GET /study': () => new Response('', { status: 200, headers: leaky }) }))).rejects.toThrow(/Referrer-Policy/);
  });

  it('L-4 smoke fails when an API answer can be cached', async () => {
    const site = fakeSite({ 'GET /api/v1/health': () => new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } }) });
    await expect(run(site)).rejects.toThrow(/health.*no-store/);
  });
});
