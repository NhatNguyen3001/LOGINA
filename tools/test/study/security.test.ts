import { randomUUID } from 'node:crypto';
import { RateLimitDTO } from '@logina/contracts';
import {
  CodeRes,
  CompletionRes,
  CreateSessionRes,
  DebriefRes,
  FinalFormRes,
  FormsRes,
  STUDY_API_PREFIX,
  STUDY_ROUTES,
  StudyInformation,
  TaskRes,
  type ParticipantQuestion,
  type SessionView,
  type StudyRouteName,
} from '@logina/contracts/study';
import { anonToken, browserAccess, signUpStudyUser, studyLiveConfig } from '@logina/test-utils';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { beforeAll, describe, expect, it } from 'vitest';
import { studyHarness } from '../../../apps/api/test/study/helpers.js';

/**
 * L-5: what a participant, a stranger or a browser must never get. By default against the study API in
 * this process and the test databases; with STUDY_SECURITY_BASE_URL set, the same tests against that
 * deployed site (the lead's Google login is needed there, to revoke a sign-in and to read the logs).
 */

const SITE = process.env.STUDY_SECURITY_BASE_URL?.replace(/\/+$/, '');
const PROJECT = 'logina-research';
const REGION = 'asia-southeast1';
const STARTED_AT = new Date();
/** Marks this run's requests in the site's request logs. */
const USER_AGENT = `logina-l5-${randomUUID()}`;

const harness = studyHarness();

const adminAuth = () => {
  const name = 'study-security-tests';
  return getAuth(getApps().find((app) => app.name === name) ?? initializeApp({ credential: applicationDefault(), projectId: PROJECT }, name));
};

interface Reply {
  status: number;
  text: string;
  headers: string;
}
interface Call extends Reply {
  route: StudyRouteName;
}
interface Person {
  uid: string;
  token: string;
}
type LocalApp = ReturnType<typeof harness.makeApp>;

let localApp: LocalApp;

async function request(method: string, path: string, token?: string, body?: unknown, app = localApp): Promise<Reply> {
  const init = {
    method,
    headers: {
      'User-Agent': USER_AGENT,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
  const url = `${STUDY_API_PREFIX}${path}`;
  const res = await (SITE ? fetch(`${SITE}${url}`, init) : app.app.request(url, init));
  return { status: res.status, text: await res.text(), headers: JSON.stringify([...res.headers]) };
}

const codeOf = (reply: Reply) => (JSON.parse(reply.text) as { code?: string }).code;

/** Locally the token is the UID itself (see the harness); on the site it is a real anonymous sign-in. */
async function newPerson(): Promise<Person> {
  if (!SITE) {
    const uid = harness.newUid();
    return { uid, token: uid };
  }
  const { uid, idToken } = await signUpStudyUser();
  return { uid, token: idToken };
}

const SEGMENT = randomUUID();
const EPOCH = randomUUID();
const actionTime = { clockSegmentId: SEGMENT, elapsedMs: 1000, clientTimestamp: STARTED_AT.toISOString(), sequenceEpochId: EPOCH, lastAllocatedSequence: 0 };
const timed = { actionTime, pendingEvents: [] };

function answerFor({ interaction }: ParticipantQuestion) {
  if (interaction.type === 'Q1') return { type: 'Q1', optionId: interaction.options[0]!.id };
  if (interaction.type === 'Q4') {
    return { type: 'Q4', placements: Object.fromEntries(interaction.slots.map((slot, i) => [slot.id, interaction.cards[i]!.id])) };
  }
  return { type: 'Q5', responses: Object.fromEntries(interaction.segments.flatMap((s) => (s.type === 'BLANK' ? [[s.id, 'x']] : []))) };
}

/** One participant whose every request must succeed; what came back is kept in `calls`. */
class Participant {
  readonly calls: Call[] = [];
  view!: SessionView;
  code = '';

  constructor(readonly person: Person) {}

  async call(route: StudyRouteName, body?: unknown): Promise<unknown> {
    const { method, path, auth, response } = STUDY_ROUTES[route];
    const reply = await request(method, path, auth === 'PUBLIC' ? undefined : this.person.token, body);
    this.calls.push({ route, ...reply });
    expect([200, 201], `${route}: ${reply.status} ${reply.status >= 400 ? reply.text : ''}`).toContain(reply.status);
    const data: unknown = JSON.parse(reply.text);
    // The contracts are strict, so an extra field fails here as well.
    expect(response.safeParse(data).success, `${route} fits its contract`).toBe(true);
    const session = (data as { session?: SessionView }).session;
    if (session) this.view = session;
    return data;
  }

  move(route: StudyRouteName, body: Record<string, unknown> = {}) {
    return this.call(route, { baseVersion: this.view.stateVersion, ...body });
  }

  async create() {
    const information = StudyInformation.parse(await this.call('getInformation'));
    const { formA } = FormsRes.parse(await this.call('getForms'));
    const created = CreateSessionRes.parse(
      await this.call('createSession', {
        studyId: information.studyId,
        studyVersion: information.studyVersion,
        informationVersion: information.informationVersion,
        eligibility: { isAdult: true, isUniversityStudent: true },
        consent: { consentVersion: formA.version, decision: 'ACCEPTED', acknowledgements: Object.fromEntries(formA.statements.map((s) => [s.id, true])) },
      }),
    );
    this.code = created.participantCode;
    return this;
  }

  async start() {
    await this.create();
    await this.move('start', { codeSavedConfirmed: true });
    return this;
  }

  /** Every route once or more, from the information page to the completion page. */
  async takePart() {
    await this.call('getAbout');
    await this.start();
    await this.call('getSession');
    CodeRes.parse(await this.call('getCode'));
    await this.move('pause', timed);
    await this.move('resume', { actionTime });
    let skipped = false;
    while (this.view.stage === 'TASK' || this.view.stage === 'EVALUATION') {
      if (this.view.stage === 'EVALUATION') await this.evaluate();
      else skipped = await this.answer(skipped);
    }
    const { debrief } = DebriefRes.parse(await this.call('getDebrief'));
    expect(debrief.items.length).toBeGreaterThan(0);
    await this.move('acknowledgeDebrief', { debriefVersion: debrief.debriefVersion });
    const { formB } = FinalFormRes.parse(await this.call('getFinalForm'));
    await this.move('finalConsent', {
      consentVersion: formB.version,
      decision: 'ACCEPTED',
      acknowledgements: Object.fromEntries(formB.statements.map((s) => [s.id, true])),
    });
    CompletionRes.parse(await this.call('getCompletion'));
    return this;
  }

  /** The current question, answered; a second one that is never challenged is skipped, so that route runs too. */
  private async answer(skipped: boolean): Promise<boolean> {
    const { question } = TaskRes.parse(await this.call('getTask'));
    const { attemptId } = question;
    const answer = answerFor(question);
    if (!skipped && question.type === 'Q5') {
      await this.move('skip', { attemptId, ...timed });
      return true;
    }
    await this.call('saveDraft', { attemptId, phase: 'INITIAL_ANSWERING', draftSeq: 1, draft: { answer, confidence: question.confidenceLevels[0] } });
    await this.call('sendEvents', {
      batchId: randomUUID(),
      sequenceEpochId: EPOCH,
      lastAllocatedSequence: 0,
      // Refused one by one, which shows what a refusal says as well.
      events: [{ eventId: randomUUID(), eventType: 'UNKNOWN' }],
    });
    const commit = { attemptId, answer, confidence: question.confidenceLevels[0], ...timed };
    await this.move('lock', commit);
    if (this.view.currentAttemptId === attemptId && this.view.currentPhase === 'CHALLENGE_PENDING') {
      await this.call('challenge', { attemptId });
      await this.call('getTask');
      await this.move('submit', commit);
    }
    return skipped;
  }

  private async evaluate() {
    await this.call('getEvaluation');
    const attemptId = this.view.currentEvaluationAttemptId;
    await this.call('saveEvaluationDraft', { attemptId, draftSeq: 1, intent: 'UNSURE', explanation: 'x' });
    await this.move('submitEvaluation', { attemptId, decision: 'SUBMITTED', intent: 'UNSURE', explanation: 'x', ...timed });
  }
}

const person = async () => new Participant(await newPerson());

/** Every key and every string of a body, with the path of each. */
function* walk(value: unknown, path = '$'): Generator<{ path: string; key?: string; value: unknown }> {
  if (value === null || typeof value !== 'object') {
    yield { path, value };
    return;
  }
  for (const [key, inner] of Object.entries(value)) {
    yield { path: `${path}.${key}`, key, value: inner };
    yield* walk(inner, `${path}.${key}`);
  }
}

let full: Participant;
let leaver: Participant;
let devToken: string;

beforeAll(async () => {
  // First, while Node still sends each project's own Referer (the browser client below changes that).
  const dev = await anonToken();
  devToken = dev.idToken;
  await dev.close();
  if (!SITE) localApp = harness.makeApp();
  [full, leaver] = await Promise.all([person().then((p) => p.takePart()), person().then((p) => p.start())]);
  await leaver.move('exit', timed);
}, 180_000);

describe('L-5 direct access from a browser', () => {
  const { databaseId, identityDatabaseId, bucket } = studyLiveConfig();
  const databases = SITE ? ['(default)', 'study-identity'] : [databaseId, identityDatabaseId];
  const buckets = [`${PROJECT}-content`, bucket];

  it('L-5.1 client SDK read and write on both study databases is permission-denied', async () => {
    for (const database of databases) {
      const { read, write } = await browserAccess(database, bucket);
      expect({ database, read, write }).toEqual({ database, read: 'permission-denied', write: 'permission-denied' });
    }
  }, 60_000);

  it('L-5.2 client Storage read and write on the content and test buckets is denied', async () => {
    for (const name of buckets) {
      const { download, upload } = await browserAccess(databaseId, name);
      expect(['storage/unauthorized', 'storage/unknown', 'storage/bucket-not-found'], `${name} download: ${download}`).toContain(download);
      expect(['storage/unauthorized', 'storage/unknown', 'storage/bucket-not-found'], `${name} upload: ${upload}`).toContain(upload);
      // The same bucket without the Firebase SDK: no public listing, no public write.
      const list = await fetch(`https://storage.googleapis.com/storage/v1/b/${name}/o`);
      const put = await fetch(`https://storage.googleapis.com/upload/storage/v1/b/${name}/o?uploadType=media&name=l5-access-check.txt`, { method: 'POST', body: 'x' });
      expect([name, list.status, put.status]).toEqual([name, 401, 401]);
    }
  }, 60_000);
});

describe('L-5 sign-in', () => {
  /** The write a real client makes first; the token decides before the body is read. */
  const tryWrite = (token: string | undefined, app?: LocalApp) => request('POST', STUDY_ROUTES.createSession.path, token, {}, app);
  const refused = (reply: Reply) => expect([reply.status, codeOf(reply)]).toEqual([401, 'UNAUTHENTICATED']);

  it('L-5.3 a token from logina-dev is rejected with 401', async () => {
    const app = SITE ? undefined : harness.makeApp({ verifyToken: (token) => adminAuth().verifyIdToken(token) });
    refused(await tryWrite(devToken, app));
    refused(await request('GET', STUDY_ROUTES.getSession.path, devToken, undefined, app));
    refused(await tryWrite(undefined, app));
    // The same check lets a sign-in of the study project through, so the refusal is about the project.
    const { idToken } = await signUpStudyUser();
    expect((await tryWrite(idToken, app)).status).toBe(400);
  }, 60_000);

  it('L-5.4 a non-anonymous or revoked token is rejected with 401', async () => {
    if (SITE) {
      // The project hands out no other kind of sign-in, so no such token can reach the site.
      const { webApiKey } = studyLiveConfig();
      const signUp = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${webApiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Referer: `${SITE}/` },
        body: JSON.stringify({ email: `l5-${randomUUID()}@example.test`, password: randomUUID(), returnSecureToken: true }),
      });
      expect([signUp.status, ((await signUp.json()) as { error?: { message?: string } }).error?.message]).toEqual([400, 'OPERATION_NOT_ALLOWED']);

      const { uid, idToken } = await signUpStudyUser();
      expect((await tryWrite(idToken)).status).toBe(400);
      // Revocation counts in whole seconds, and only sign-ins before it are revoked.
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      await adminAuth().revokeRefreshTokens(uid);
      refused(await tryWrite(idToken));
      return;
    }
    const uid = harness.newUid();
    const signedInWith = (provider: string) => ({ uid, firebase: { sign_in_provider: provider } }) as unknown as DecodedIdToken;
    for (const provider of ['password', 'google.com', 'custom']) {
      refused(await tryWrite(uid, harness.makeApp({ verifyToken: async () => signedInWith(provider) })));
    }
    const revoked = harness.makeApp({
      verifyToken: async (_token, checkRevoked) => {
        if (checkRevoked) throw Object.assign(new Error('revoked'), { code: 'auth/id-token-revoked' });
        return signedInWith('anonymous');
      },
    });
    for (const { method, path, auth } of Object.values(STUDY_ROUTES)) {
      if (auth === 'PARTICIPANT' && method !== 'GET') refused(await request(method, path, uid, {}, revoked));
    }
  }, 60_000);
});

describe('L-5 what participants see', () => {
  it("L-5.5 a participant cannot read another participant's session through any route", async () => {
    const [victim, attacker, stranger] = await Promise.all([
      person().then((p) => p.start()),
      person().then((p) => p.start()),
      newPerson(),
    ]);
    const { question } = TaskRes.parse(await victim.call('getTask'));
    const own = TaskRes.parse(await attacker.call('getTask')).question;
    const { attemptId } = question;
    const answer = answerFor(question);
    const secrets = [victim.view.sessionId, attemptId, victim.code, victim.person.uid];
    const leaksNothing = (what: string, reply: Reply) => {
      for (const secret of secrets) expect(reply.text.includes(secret) || reply.headers.includes(secret), `${what} names the victim`).toBe(false);
    };

    // A signed-in person without a session gets nothing from any participant route.
    for (const [name, { method, path, auth }] of Object.entries(STUDY_ROUTES)) {
      if (auth === 'PUBLIC' || method !== 'GET') continue;
      const reply = await request(method, path, stranger.token);
      expect(reply.status, name).toBe(404);
      leaksNothing(name, reply);
    }

    // The only identifier a body can carry is the attempt's: someone else's is refused everywhere.
    const { stateVersion: baseVersion } = attacker.view;
    const commit = { baseVersion, attemptId, answer, confidence: question.confidenceLevels[0], ...timed };
    const bodies: Partial<Record<StudyRouteName, unknown>> = {
      saveDraft: { attemptId, phase: 'INITIAL_ANSWERING', draftSeq: 9, draft: { answer, confidence: null } },
      lock: commit,
      submit: commit,
      challenge: { attemptId },
      skip: { baseVersion, attemptId, ...timed },
      saveEvaluationDraft: { attemptId, draftSeq: 9, intent: 'UNSURE', explanation: null },
      submitEvaluation: { baseVersion, attemptId, decision: 'SUBMITTED', intent: 'UNSURE', explanation: null, ...timed },
    };
    for (const [name, body] of Object.entries(bodies)) {
      const { method, path } = STUDY_ROUTES[name as StudyRouteName];
      const reply = await request(method, path, attacker.person.token, body);
      expect([404, 409], `${name}: ${reply.status}`).toContain(reply.status);
      leaksNothing(name, reply);
    }

    // No route takes a session ID, in the path or as a query parameter.
    const { sessionId } = victim.view;
    expect((await request('GET', `/session/${sessionId}`, attacker.person.token)).status).toBe(404);
    expect((await request('GET', `/sessions/${sessionId}`, attacker.person.token)).status).toBe(404);
    const query = await request('GET', `/session?sessionId=${sessionId}`, attacker.person.token);
    expect([query.status, codeOf(query)]).toEqual([400, 'VALIDATION_FAILED']);

    // Both sessions are where they were.
    const after = TaskRes.parse(await victim.call('getTask'));
    expect(after.question).toEqual(question);
    expect(after.session.stateVersion).toBe(victim.view.stateVersion);
    expect(TaskRes.parse(await attacker.call('getTask')).question.attemptId).toBe(own.attemptId);
  }, 120_000);

  it('L-5.6 every participant response in a full synthetic session contains no answerKey, condition, CC, MC, accepted, uid or other session IDs', () => {
    const FORBIDDEN_KEYS = /^(answerKey|condition|conditionReservation|uid|codeHmac|initialScore|finalScore|correct|eligib.*|allocation|qualityFlags|flags)$/i;
    // Between them the two sessions use every route there is.
    expect([...new Set([...full.calls, ...leaver.calls].map((c) => c.route))].sort()).toEqual(Object.keys(STUDY_ROUTES).sort());
    for (const { calls, person: self, view } of [full, leaver]) {
      for (const { route, text } of calls) {
        for (const { path, key, value } of walk(JSON.parse(text))) {
          const at = `${route} ${path}`;
          expect(key ?? '', at).not.toMatch(FORBIDDEN_KEYS);
          // A draft answers `accepted: true`; a question's accepted answers would be a list.
          if (key === 'accepted') expect([route.endsWith('Draft'), typeof value], at).toEqual([true, 'boolean']);
          if (typeof value !== 'string') continue;
          expect(value, at).not.toMatch(/^(CC|MC|NONE)$/);
          expect(value.includes(self.uid), `${at} holds the uid`).toBe(false);
          for (const id of value.match(/sse_[0-9A-Za-z]+/g) ?? []) expect(id, at).toBe(view.sessionId);
        }
      }
    }
  });

  it('L-5.7 the participant code appears only in POST /sessions, GET /session/code and GET /completion', () => {
    const plain = (text: string) => text.toUpperCase().replace(/[^0-9A-Z*~$=]/g, '');
    for (const { calls, code } of [full, leaver]) {
      const carriers = calls.filter((c) => plain(c.text).includes(plain(code)) || plain(c.headers).includes(plain(code))).map((c) => c.route);
      const allowed = ['createSession', 'getCode', 'getCompletion'].filter((route) => calls.some((c) => c.route === route));
      expect([...new Set(carriers)].sort()).toEqual(allowed);
      for (const call of calls) expect(plain(call.headers).includes(plain(code)), `${call.route} headers`).toBe(false);
    }
  });
});

describe('L-5 limits and logs', () => {
  const limited = (replies: Reply[], action: string) => {
    const reply = replies.find((r) => r.status === 429);
    expect(reply, `${action}: ${replies.map((r) => r.status).join(' ')}`).toBeDefined();
    const { action: said, ...rest } = JSON.parse(reply!.text) as { action: string };
    expect(said).toBe(action);
    // RateLimitDTO, whose own action list holds the hackathon's two names only.
    expect(RateLimitDTO.omit({ action: true }).safeParse(rest).success).toBe(true);
    expect(reply!.headers.toLowerCase()).toContain('retry-after');
  };

  it('L-5.8 session creation and event rate limits answer 429 with RateLimitDTO', async () => {
    const someone = await person().then((p) => p.start());
    const { token } = someone.person;
    const created = JSON.parse(someone.calls.find((c) => c.route === 'createSession')!.text) as { session: SessionView };
    const information = StudyInformation.parse(await someone.call('getInformation'));
    const { formA } = FormsRes.parse(await someone.call('getForms'));
    const again = {
      studyId: created.session.studyId,
      studyVersion: created.session.studyVersion,
      informationVersion: information.informationVersion,
      eligibility: { isAdult: true, isUniversityStudent: true },
      consent: { consentVersion: formA.version, decision: 'ACCEPTED', acknowledgements: Object.fromEntries(formA.statements.map((s) => [s.id, true])) },
    };
    // 5 an hour per sign-in; the window may turn over once while this runs.
    const creations: Reply[] = [];
    while (creations.length < 11 && !creations.some((r) => r.status === 429)) creations.push(await request('POST', '/sessions', token, again));
    limited(creations, 'STUDY_SESSION_CREATE');
    expect(creations.filter((r) => r.status !== 429).every((r) => r.status === 409)).toBe(true);

    const batch = () => ({ batchId: randomUUID(), sequenceEpochId: EPOCH, lastAllocatedSequence: 0, events: [{ eventType: 'UNKNOWN' }] });
    // The site's own limit is 120 a minute; here a small one shows the same answer.
    const app = SITE ? undefined : harness.makeApp({}, { STUDY_RATE_EVENTS: '3' });
    const batches: Reply[] = [];
    while (batches.length < 260 && !batches.some((r) => r.status === 429)) {
      batches.push(...(await Promise.all(Array.from({ length: 5 }, () => request('POST', STUDY_ROUTES.sendEvents.path, token, batch(), app)))));
    }
    limited(batches, 'STUDY_EVENTS');
  }, 180_000);

  it('L-5.9 staging request logs for a synthetic session contain neither its code nor its uid', async () => {
    // A refused request is what the API itself logs.
    const refused = await request('POST', STUDY_ROUTES.start.path, full.person.token, { baseVersion: 1, codeSavedConfirmed: true });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    const secrets = [full, leaver].flatMap(({ code, person: { uid, token } }) => [code, code.replace(/-/g, ''), uid, ...(SITE ? [token] : [])]);
    const clean = (logs: string) => {
      for (const [i, secret] of secrets.entries()) expect(logs.includes(secret), `secret ${i} is in the logs`).toBe(false);
    };
    if (!SITE) {
      expect(localApp.logs.length).toBeGreaterThan(0);
      clean(JSON.stringify(localApp.logs));
      return;
    }
    const { access_token } = await applicationDefault().getAccessToken();
    const read = async (filter: string) => {
      const entries: unknown[] = [];
      let pageToken: string | undefined;
      do {
        const res = await fetch('https://logging.googleapis.com/v2/entries:list', {
          method: 'POST',
          headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json', 'x-goog-user-project': PROJECT },
          body: JSON.stringify({
            resourceNames: [`projects/${PROJECT}`, `projects/${PROJECT}/locations/${REGION}/buckets/study-requests/views/_AllLogs`],
            filter: `timestamp>="${STARTED_AT.toISOString()}" AND ${filter}`,
            pageSize: 1000,
            pageToken,
          }),
        });
        expect(res.status, 'reading the logs').toBe(200);
        const page = (await res.json()) as { entries?: unknown[]; nextPageToken?: string };
        entries.push(...(page.entries ?? []));
        pageToken = page.nextPageToken;
      } while (pageToken);
      return entries;
    };
    const service = 'resource.type="cloud_run_revision" AND resource.labels.service_name="study-api"';
    // Logs arrive late: wait until all requests of the two sessions are there, then read everything since the start.
    const expected = full.calls.length + leaver.calls.length;
    let seen = 0;
    for (let i = 0; i < 30 && seen < expected; i++) {
      seen = (await read(`${service} AND httpRequest.userAgent="${USER_AGENT}"`)).length;
      if (seen < expected) await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
    expect(seen).toBeGreaterThanOrEqual(expected);
    const all = await read(service);
    expect(all.some((entry) => (entry as { jsonPayload?: { code?: string } }).jsonPayload?.code)).toBe(true);
    clean(JSON.stringify(all));
  }, 180_000);
});
