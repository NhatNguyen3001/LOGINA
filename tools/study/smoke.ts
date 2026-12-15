import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  CreateSessionRes,
  FormsRes,
  SessionRes,
  SessionWithAckRes,
  STUDY_API_PREFIX,
  StudyInformation,
  TaskRes,
} from '@logina/contracts/study';

/**
 * Checks a deployed study site as one fresh anonymous participant: web shell, health, information,
 * create session, start, current question, exit. Prints each session's stateVersion; never the
 * participant code, the token or any content. Run: pnpm study:smoke --base-url <url>
 * The study browser key comes from STUDY_WEB_API_KEY (tools/deploy-study.sh reads apps/web/.env.study).
 */
export interface StudySmokeOptions {
  baseUrl: string;
  apiKey: string;
  fetch?: typeof globalThis.fetch;
  log?: (line: string) => void;
}

/** The part of a zod schema the smoke uses (the repo root does not depend on zod itself). */
interface Schema<T> {
  safeParse(data: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[] }[] } };
}

const SIGN_UP = 'https://identitytoolkit.googleapis.com/v1/accounts:signUp';

export async function runStudySmoke(options: StudySmokeOptions): Promise<void> {
  const base = options.baseUrl.replace(/\/+$/, '');
  const fetch = options.fetch ?? globalThis.fetch;
  const log = options.log ?? console.log;

  function fail(step: string, why: string): never {
    throw new Error(`Smoke failed at ${step}: ${why}`);
  }

  /** Error bodies are { code, message }; only the code is printed. */
  async function expectStatus(step: string, response: Response, allowed: number[]): Promise<void> {
    if (allowed.includes(response.status)) return;
    const code = await response
      .json()
      .then((body: unknown) => {
        const code = (body as { code?: unknown } | null)?.code;
        return typeof code === 'string' ? code : 'no code';
      })
      .catch(() => 'no JSON body');
    fail(step, `HTTP ${response.status} (${code})`);
  }

  function expectNoStore(step: string, response: Response): void {
    if (!response.headers.get('cache-control')?.includes('no-store')) fail(step, 'Cache-Control is not no-store');
  }

  /** Prints only the paths of mismatching fields, never their values. */
  async function parse<T>(step: string, response: Response, schema: Schema<T>): Promise<T> {
    const result = schema.safeParse(await response.json().catch(() => undefined));
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.map(String).join('.') || '(root)');
      fail(step, `body does not match its contract at ${[...new Set(paths)].join(', ')}`);
    }
    return result.data;
  }

  const api = (path: string, init: { method?: string; token?: string; idempotent?: boolean; body?: unknown } = {}) =>
    fetch(`${base}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        ...(init.idempotent ? { 'Idempotency-Key': crypto.randomUUID() } : {}),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  const study = (path: string, init?: Parameters<typeof api>[1]) => api(`${STUDY_API_PREFIX}${path}`, init);

  // Web shell (Hosting headers from firebase.study.json)
  const shell = await fetch(`${base}/study`);
  await expectStatus('web shell', shell, [200]);
  if (!shell.headers.get('content-type')?.includes('text/html')) fail('web shell', 'not HTML');
  expectNoStore('web shell', shell);
  if (!shell.headers.get('content-security-policy')) fail('web shell', 'no Content-Security-Policy');
  if (shell.headers.get('referrer-policy') !== 'no-referrer') fail('web shell', 'Referrer-Policy is not no-referrer');
  log('ok  web shell: HTML, no-store, Content-Security-Policy, no-referrer');

  const health = await api('/api/v1/health');
  await expectStatus('health', health, [200]);
  expectNoStore('health', health);
  log('ok  health');

  const informationRes = await study('/information');
  await expectStatus('information', informationRes, [200]);
  expectNoStore('information', informationRes);
  const information = await parse('information', informationRes, StudyInformation);
  log(`ok  information: ${information.studyId} ${information.studyVersion}`);

  const formsRes = await study('/consent/forms');
  await expectStatus('consent forms', formsRes, [200]);
  const { formA } = await parse('consent forms', formsRes, FormsRes);
  log(`ok  consent forms: Form A ${formA.version}`);

  const signUp = await fetch(`${SIGN_UP}?key=${encodeURIComponent(options.apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: `${base}/` },
    body: JSON.stringify({ returnSecureToken: true }),
  });
  if (!signUp.ok) fail('anonymous sign-up', `HTTP ${signUp.status}`);
  const token = ((await signUp.json()) as { idToken?: unknown }).idToken;
  if (typeof token !== 'string' || token.length === 0) fail('anonymous sign-up', 'no idToken');
  log('ok  anonymous sign-up');

  const createRes = await study('/sessions', {
    method: 'POST',
    token,
    idempotent: true,
    body: {
      studyId: information.studyId,
      studyVersion: information.studyVersion,
      informationVersion: information.informationVersion,
      eligibility: { isAdult: true, isUniversityStudent: true },
      consent: {
        consentVersion: formA.version,
        decision: 'ACCEPTED',
        acknowledgements: Object.fromEntries(formA.statements.map((statement) => [statement.id, true])),
      },
    },
  });
  await expectStatus('create session', createRes, [200, 201]);
  expectNoStore('create session', createRes);
  const created = (await parse('create session', createRes, CreateSessionRes)).session;
  if (created.status !== 'CREATED') fail('create session', `status ${created.status}, expected CREATED`);
  log(`ok  create session: ${created.status} / ${created.stage}, stateVersion ${created.stateVersion}`);

  const clockSegmentId = crypto.randomUUID();
  const sequenceEpochId = crypto.randomUUID();
  const startRes = await study('/session/start', {
    method: 'POST',
    token,
    idempotent: true,
    body: { baseVersion: created.stateVersion, codeSavedConfirmed: true },
  });
  await expectStatus('start', startRes, [200]);
  const started = (await parse('start', startRes, SessionRes)).session;
  if (started.status !== 'ACTIVE' || started.stage !== 'TASK') fail('start', `${started.status} / ${started.stage}, expected ACTIVE / TASK`);
  const startedAt = Date.now();
  log(`ok  start: ${started.status} / ${started.stage}, stateVersion ${started.stateVersion}`);

  const taskRes = await study('/tasks/current', { token });
  await expectStatus('current question', taskRes, [200]);
  const task = await parse('current question', taskRes, TaskRes);
  log(`ok  current question: ${task.question.questionIndex} of ${task.question.totalQuestions}, stateVersion ${task.session.stateVersion}`);

  const exitRes = await study('/session/exit', {
    method: 'POST',
    token,
    idempotent: true,
    body: {
      baseVersion: task.session.stateVersion,
      actionTime: { clockSegmentId, elapsedMs: Date.now() - startedAt, clientTimestamp: new Date().toISOString(), sequenceEpochId, lastAllocatedSequence: 0 },
      pendingEvents: [],
    },
  });
  await expectStatus('exit', exitRes, [200]);
  const exited = (await parse('exit', exitRes, SessionWithAckRes)).session;
  if (exited.status !== 'ENDED') fail('exit', `status ${exited.status}, expected ENDED`);
  log(`ok  exit: ${exited.status} / ${exited.stage}, stateVersion ${exited.stateVersion}`);

  log('Study smoke passed.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { 'base-url': { type: 'string' } } });
  const baseUrl = values['base-url'];
  const apiKey = process.env.STUDY_WEB_API_KEY;
  if (!baseUrl || !apiKey) {
    console.error('Pass --base-url and set STUDY_WEB_API_KEY (the study browser key, VITE_FIREBASE_API_KEY in apps/web/.env.study).');
    process.exit(1);
  }
  runStudySmoke({ baseUrl, apiKey }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
