import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { cloudTasksEnqueue } from './jobs/enqueue.js';
import { createStudyApp } from './study/app.js';
import { kmsCodeCipher } from './study/code-cipher.js';
import { loadStudyEnv } from './study/config.js';
import { cryptoRng } from './study/rng.js';

type Env = Record<string, string | undefined>;
type ServerApp = { fetch: (request: Request) => Response | Promise<Response> };
export type AppFactories = Record<'education' | 'study', (env: Env) => ServerApp>;

function educationApp(env: Env): ServerApp {
  const config = loadConfig(env);
  const firebase = initializeApp({ credential: applicationDefault(), projectId: config.projectId });
  const bucket = getStorage(firebase).bucket(config.materialsBucket);

  return createApp({
    db: getFirestore(firebase, config.databaseId),
    auth: getAuth(firebase),
    enqueue: cloudTasksEnqueue(env),
    config,
    now: () => new Date(),
    files: {
      read: async (path) => (await bucket.file(path).download())[0],
      size: async (path) => Number((await bucket.file(path).getMetadata())[0].size),
      remove: async (path) => {
        await bucket.file(path).delete({ ignoreNotFound: true });
      },
      signWriteUrl: async (path, contentType, expires) =>
        (await bucket.file(path).getSignedUrl({ version: 'v4', action: 'write', contentType, expires }))[0],
      signReadUrl: async (path, expires) =>
        (await bucket.file(path).getSignedUrl({ version: 'v4', action: 'read', expires }))[0],
    },
  });
}

function studyApp(env: Env): ServerApp {
  const studyEnv = loadStudyEnv(env);
  const firebase = initializeApp({ credential: applicationDefault(), projectId: studyEnv.STUDY_PROJECT_ID }, 'study');
  const auth = getAuth(firebase);
  const bucket = getStorage(firebase).bucket(studyEnv.STUDY_CONTENT_BUCKET);

  return createStudyApp({
    env: studyEnv,
    db: getFirestore(firebase, studyEnv.STUDY_DATABASE_ID),
    identityDb: getFirestore(firebase, studyEnv.STUDY_IDENTITY_DATABASE_ID),
    verifyToken: (idToken, checkRevoked) => auth.verifyIdToken(idToken, checkRevoked),
    signUrl: async (objectName, ttlSeconds) =>
      (await bucket.file(objectName).getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + ttlSeconds * 1000 }))[0],
    cipher: kmsCodeCipher(studyEnv.STUDY_CODE_KMS_KEY),
    rng: cryptoRng,
    now: () => new Date(),
    log: (entry) => console.log(JSON.stringify(entry)),
  });
}

/** `APP_MODE` unset is the hackathon app; `study` is Research Mode. Anything else stops the server. */
export function buildServerApp(env: Env, factories: AppFactories = { education: educationApp, study: studyApp }): ServerApp {
  if (env.APP_MODE === undefined) return factories.education(env);
  if (env.APP_MODE === 'study') return factories.study(env);
  throw new Error(`APP_MODE must be unset or "study", not ${JSON.stringify(env.APP_MODE)}.`);
}
