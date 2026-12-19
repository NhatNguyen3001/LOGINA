import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { OAuth2Client } from 'google-auth-library';
import { Hono } from 'hono';
import { loadFixture } from '@logina/domain';
import { vertexGenai } from './ai/gemini.js';
import { loadWorkerConfig } from './config.js';
import { exportRow } from './research/export-row.js';
import { googleSheet } from './research/sheets.js';
import { loadStudyWorkerEnv } from './study/config.js';
import { createStudyWorker } from './study/sweep.js';
import { createWorker } from './worker.js';

type Env = Record<string, string | undefined>;
type WorkerApp = Pick<Hono, 'fetch'>;
export type WorkerFactories = Record<'education' | 'study', (env: Env) => WorkerApp>;

function educationWorker(env: Env): WorkerApp {
  const config = loadWorkerConfig(env);
  const project = env.GCP_PROJECT_ID ?? 'logina-dev';
  const firebase = initializeApp({ credential: applicationDefault(), projectId: project });

  const db = getFirestore(firebase, env.FIRESTORE_DATABASE_ID || '(default)');
  const sheet = env.RESEARCH_SHEET_ID ? googleSheet(env.RESEARCH_SHEET_ID) : null;

  const worker = createWorker({
    db,
    bucket: getStorage(firebase).bucket(config.materialsBucket),
    genai: vertexGenai(project, env.VERTEX_LOCATION ?? 'global'),
    config,
    loadFixture,
  });

  const app = new Hono();
  app.post('/jobs/run', async (c) => {
    const { jobId, type } = (await c.req.json()) as { jobId: string; type?: string };
    if (type === 'EXPORT_ROW') await exportRow(db, sheet, jobId);
    else await worker.runJob(jobId);
    return c.json({ ok: true });
  });
  return app;
}

function studyWorker(env: Env): WorkerApp {
  const studyEnv = loadStudyWorkerEnv(env);
  const firebase = initializeApp({ credential: applicationDefault(), projectId: studyEnv.STUDY_PROJECT_ID }, 'study');
  const google = new OAuth2Client();

  return createStudyWorker({
    env: studyEnv,
    db: getFirestore(firebase, studyEnv.STUDY_DATABASE_ID),
    verifyToken: async (idToken, audience) => (await google.verifyIdToken({ idToken, audience })).getPayload() ?? {},
    now: () => new Date(),
    log: (entry) => console.log(JSON.stringify(entry)),
  });
}

/** `APP_MODE` unset is the hackathon worker; `study` is Research Mode. Anything else stops the server. */
export function buildWorkerApp(env: Env, factories: WorkerFactories = { education: educationWorker, study: studyWorker }): WorkerApp {
  if (env.APP_MODE === undefined) return factories.education(env);
  if (env.APP_MODE === 'study') return factories.study(env);
  throw new Error(`APP_MODE must be unset or "study", not ${JSON.stringify(env.APP_MODE)}.`);
}
