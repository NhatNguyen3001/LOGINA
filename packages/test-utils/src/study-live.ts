import { execFileSync, execSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { applicationDefault, getApps, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore, type Firestore as AdminFirestore } from 'firebase-admin/firestore';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { getBytes, ref, uploadBytes } from 'firebase/storage';
import { anonClient, studyLiveConfig, type Env } from './live.js';

const STUDY_ADMIN_APP = 'logina-study-tests';
const STUDY_REFERER = 'https://logina-research.web.app/';
const SIGN_UP_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:signUp';
const ROOT_ENV_FILE = fileURLToPath(new URL('../../../.env.study', import.meta.url));

/** The hackathon tests set these in vitest.global-setup.ts; the study file must never change them. */
const NEVER_FROM_FILE = ['GOOGLE_CLOUD_PROJECT', 'FIRESTORE_DATABASE_ID'];
const SECRETS = [
  ['STUDY_TEST_CODE_HMAC_SECRET_NAME', 'STUDY_TEST_CODE_HMAC_SECRET'],
  ['STUDY_TEST_EXPORT_HMAC_SECRET_NAME', 'STUDY_TEST_EXPORT_HMAC_SECRET'],
] as const;

export interface StudyDatabases {
  db: AdminFirestore;
  identityDb: AdminFirestore;
}

/** Admin access to the two research test databases, through Application Default Credentials. */
export function studyFirestore(env: Env = process.env): StudyDatabases {
  const config = studyLiveConfig(env);
  const app =
    getApps().find((candidate) => candidate.name === STUDY_ADMIN_APP) ??
    initializeAdminApp({ credential: applicationDefault(), projectId: config.projectId }, STUDY_ADMIN_APP);
  return { db: getAdminFirestore(app, config.databaseId), identityDb: getAdminFirestore(app, config.identityDatabaseId) };
}

/**
 * A new anonymous user on the research project, as a participant's browser would create one.
 * No cleanup: anonymous users hold no data, and developers have no right to delete Auth users.
 */
export async function signUpStudyUser(env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<{ uid: string; idToken: string }> {
  const { webApiKey } = studyLiveConfig(env);
  const res = await fetchImpl(`${SIGN_UP_URL}?key=${encodeURIComponent(webApiKey)}`, {
    method: 'POST',
    // The study key only accepts its own sites, and Node sends no Referer by itself.
    headers: { 'Content-Type': 'application/json', Referer: STUDY_REFERER },
    body: JSON.stringify({ returnSecureToken: true }),
  });
  const body = (await res.json()) as { localId?: string; idToken?: string; error?: { message?: string } };
  if (!res.ok || !body.localId || !body.idToken) {
    throw new Error(`Anonymous sign-up on the research project failed (${res.status} ${body.error?.message ?? 'no message'}).`);
  }
  return { uid: body.localId, idToken: body.idToken };
}

/**
 * What a signed-in browser can do directly with a study database and bucket: the error code per
 * operation, or `allowed`. The paths name nothing real, so an unexpected write is easy to find.
 */
export async function browserAccess(databaseId: string, bucket: string, env: Env = process.env): Promise<Record<'read' | 'write' | 'download' | 'upload', string>> {
  const { projectId, webApiKey } = studyLiveConfig(env);
  const client = await anonClient({ projectId, databaseId, bucket }, { FIREBASE_WEB_API_KEY: webApiKey });
  client.storage.maxOperationRetryTime = 5_000;
  client.storage.maxUploadRetryTime = 5_000;
  const outcome = (operation: Promise<unknown>) => operation.then(() => 'allowed', (error: { code?: string }) => error.code ?? String(error));
  try {
    const document = doc(client.db, 'studySessions/l5-access-check');
    const object = ref(client.storage, 'l5-access-check.txt');
    const [read, write, download, upload] = await Promise.all([
      outcome(getDoc(document)),
      outcome(setDoc(document, { check: true })),
      outcome(getBytes(object)),
      outcome(uploadBytes(object, new Uint8Array([1]))),
    ]);
    return { read, write, download, upload };
  } finally {
    await client.close();
  }
}

/** A study ID no other test file uses: `test-` plus 10 lowercase letters. */
export function uniqueStudyId(): string {
  let id = 'test-';
  for (let i = 0; i < 10; i++) id += String.fromCharCode(97 + randomInt(26));
  return id;
}

export interface LoadStudyTestEnvOptions {
  env?: Env;
  /** Defaults to the repo root `.env.study`. */
  path?: string;
  /** Returns a secret's current value; defaults to `gcloud secrets versions access latest`. */
  readSecret?: (secretName: string) => string;
}

/** `projects/P/secrets/S` (the .env.study form) becomes `--secret=S --project=P`; gcloud answers 404 to the full name. */
export function gcloudSecretArgs(secretName: string): string[] {
  const full = /^projects\/([^/]+)\/secrets\/([^/]+)$/.exec(secretName);
  const target = full ? [`--secret=${full[2]}`, `--project=${full[1]}`] : [`--secret=${secretName}`];
  return ['secrets', 'versions', 'access', 'latest', ...target];
}

function gcloudSecret(secretName: string): string {
  if (!/^[\w./-]+$/.test(secretName)) throw new Error(`Secret name ${JSON.stringify(secretName)} has characters a secret name cannot have.`);
  const args = gcloudSecretArgs(secretName);
  try {
    // On Windows gcloud is gcloud.cmd, which only runs through a shell; the name was checked above.
    return process.platform === 'win32'
      ? execSync(['gcloud', ...args].join(' '), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      : execFileSync('gcloud', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (cause) {
    const detail = String((cause as { stderr?: unknown }).stderr ?? cause).split('\n')[0];
    throw new Error(`Could not read secret ${secretName} with gcloud (${detail}). Ask the lead for access (CLOUD-SETUP 1.7).`, { cause });
  }
}

/**
 * Loads the repo root `.env.study` when it exists, without overwriting a variable that is already set
 * or the hackathon's project and database. Then, only when the secret names are set, reads the two
 * test HMAC secret values from Secret Manager. A machine without `.env.study` gets nothing.
 */
export function loadStudyTestEnv(options: LoadStudyTestEnvOptions = {}): void {
  const env = options.env ?? process.env;
  const path = options.path ?? ROOT_ENV_FILE;
  const readSecret = options.readSecret ?? gcloudSecret;
  if (existsSync(path)) {
    for (const [name, value] of Object.entries(parseEnv(readFileSync(path, 'utf8')))) {
      if (NEVER_FROM_FILE.includes(name) || env[name] !== undefined) continue;
      env[name] = value;
    }
  }
  for (const [nameVar, valueVar] of SECRETS) {
    const secretName = env[nameVar];
    if (!secretName || env[valueVar]) continue;
    env[valueVar] = readSecret(secretName).trim();
  }
}
