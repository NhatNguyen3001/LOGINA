import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { serve } from '@hono/node-server';
import { loadStudyTestEnv } from '@logina/test-utils';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createStudyApp } from '../../apps/api/src/study/app.js';
import { kmsCodeCipher } from '../../apps/api/src/study/code-cipher.js';
import { loadStudyEnv } from '../../apps/api/src/study/config.js';
import { cryptoRng } from '../../apps/api/src/study/rng.js';

/** The study API against the test databases, for local runs. Synthetic content only; collection stays off. */
loadStudyTestEnv();
const PORT = Number(process.env.PORT ?? 8081);
const fixtures = new URL('./fixtures/', import.meta.url);
const bundle = JSON.parse(readFileSync(new URL('study.synthetic.json', fixtures), 'utf8')) as { config: { version: string } };
const test = process.env;

const env = loadStudyEnv({
  ...test,
  STUDY_PROJECT_ID: test.STUDY_TEST_PROJECT_ID,
  STUDY_DATABASE_ID: test.STUDY_TEST_DATABASE_ID,
  STUDY_IDENTITY_DATABASE_ID: test.STUDY_TEST_IDENTITY_DATABASE_ID,
  STUDY_CONTENT_BUCKET: test.STUDY_TEST_BUCKET,
  STUDY_CODE_KMS_KEY: test.STUDY_TEST_KMS_KEY,
  STUDY_CODE_HMAC_SECRET: test.STUDY_TEST_CODE_HMAC_SECRET,
  STUDY_ID: 'logina-study',
  STUDY_ACTIVE_VERSION: bundle.config.version,
  STUDY_ALLOW_SYNTHETIC: 'true',
  STUDY_COLLECTION_ENABLED: 'false',
});

const firebase = initializeApp({ credential: applicationDefault(), projectId: env.STUDY_PROJECT_ID }, 'study');
const auth = getAuth(firebase);

const api = createStudyApp({
  env,
  db: getFirestore(firebase, env.STUDY_DATABASE_ID),
  identityDb: getFirestore(firebase, env.STUDY_IDENTITY_DATABASE_ID),
  // A developer account can neither check revocation nor sign URLs; staging checks the real calls.
  verifyToken: (idToken) => auth.verifyIdToken(idToken, false),
  signUrl: async (objectName) => `http://localhost:${PORT}/__dev/assets/${encodeURIComponent(objectName)}`,
  cipher: kmsCodeCipher(env.STUDY_CODE_KMS_KEY),
  rng: cryptoRng,
  now: () => new Date(),
  log: (entry) => console.log(JSON.stringify(entry)),
});

const TYPES: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const ASSETS = '/__dev/assets/';
const asset = (name: string): Response => {
  try {
    return new Response(readFileSync(new URL(`assets/${name}`, fixtures)), {
      headers: { 'Content-Type': TYPES[extname(name)] ?? 'application/octet-stream' },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
};
/** The asset route exists only here, never in createStudyApp. */
const fetch = (request: Request) => {
  const { pathname } = new URL(request.url);
  return pathname.startsWith(ASSETS) ? asset(basename(decodeURIComponent(pathname.slice(ASSETS.length)))) : api.fetch(request);
};

serve({ fetch, port: PORT }, () => console.log(`Study API on http://localhost:${PORT}`));
