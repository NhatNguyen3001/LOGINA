import { liveConfig } from './packages/test-utils/src/live.ts';
import { loadStudyTestEnv } from './packages/test-utils/src/study-live.ts';

function readConfig() {
  try {
    // Research Mode: the repo root .env.study and the two test secrets, when this machine has them.
    loadStudyTestEnv();
    return liveConfig();
  } catch (error) {
    // Vitest reports any global setup error only as "code.charCodeAt is not a function", so say it here first.
    console.error(`\nTest setup failed: ${(error as Error).message}\n`);
    throw error;
  }
}

/** Tests run against the live project (AGENTS.md). Later tasks read these from env. */
export default function setup() {
  const { projectId, databaseId, bucket } = readConfig();
  process.env.GOOGLE_CLOUD_PROJECT = projectId;
  process.env.FIRESTORE_DATABASE_ID = databaseId;
  process.env.MATERIALS_BUCKET = bucket;
}
