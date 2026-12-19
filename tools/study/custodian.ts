import { randomUUID } from 'node:crypto';
import { runStudyTx, studyAudit, type StoredStudyAudit } from '@logina/db/study';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { codeHmac, normaliseCode } from '../../apps/api/src/study/codes.js';

/** What the custodian CLIs share: configuration, the two databases, the code and the audit line. */

const PROJECTS = ['logina-research'];

export type Env = Record<string, string | undefined>;

export function need(name: string, value: string | undefined): string {
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

export function secret(env: Env, name: string): Buffer {
  const key = Buffer.from(need(name, env[name]), 'base64');
  if (key.length < 32) throw new Error(`${name} must be at least 32 bytes, base64.`);
  return key;
}

export function connect(env: Env) {
  const projectId = need('STUDY_PROJECT_ID', env.STUDY_PROJECT_ID);
  if (!PROJECTS.includes(projectId)) throw new Error(`STUDY_PROJECT_ID ${projectId} is not an allowed study project.`);
  const databaseId = need('STUDY_DATABASE_ID', env.STUDY_DATABASE_ID);
  const identityDatabaseId = need('STUDY_IDENTITY_DATABASE_ID', env.STUDY_IDENTITY_DATABASE_ID);
  const name = `study-custodian-${projectId}`;
  const app = getApps().find((a) => a.name === name) ?? initializeApp({ credential: applicationDefault(), projectId }, name);
  return { db: getFirestore(app, databaseId), identityDb: getFirestore(app, identityDatabaseId), app };
}

/** The real removal of a sign-in; a user that is already gone counts as removed. */
export const authUserDeleter = (env: Env) => async (uid: string) => {
  try {
    await getAuth(connect(env).app).deleteUser(uid);
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'auth/user-not-found') throw error;
  }
};

/** The lookup key of a typed code. Refused before anything is read when the check character does not fit. */
export function lookupKey(env: Env, typed: string | undefined): string {
  const code = normaliseCode(need('--code', typed));
  if (!code) throw new Error('This is not a participant code: the check character does not fit. Check it with the participant.');
  return codeHmac(code, secret(env, 'STUDY_CODE_HMAC_SECRET'));
}

/** Never codes, answers or session IDs. */
export const audit = (identityDb: Firestore, entry: StoredStudyAudit) =>
  runStudyTx(identityDb, async (tx) => studyAudit.create(tx, identityDb, [randomUUID()], entry));

export function fail(error: unknown): void {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
