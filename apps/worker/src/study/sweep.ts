import { newId } from '@logina/db';
import { expireSession } from '@logina/db/study';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { Hono } from 'hono';
import type { StudyWorkerEnv } from './config.js';

const PATH = '/internal/study/sweep-expired';
const PAGE = 100;

export interface StudyWorkerDeps {
  env: StudyWorkerEnv;
  db: Firestore;
  /** Checks the signature, expiry and audience of a Google OIDC token and returns its claims. */
  verifyToken: (idToken: string, audience: string[]) => Promise<{ email?: string; email_verified?: boolean }>;
  now: () => Date;
  log: (entry: { route: string; ended: number; failed: number }) => void;
}

/** APP-FLOW section 3: ends sessions nobody touched after they expired. Safe to run again at any time. */
async function sweep({ env, db, now }: StudyWorkerDeps): Promise<{ ended: number; failed: number }> {
  const at = now();
  const due = db
    .collection('studySessions')
    .where('status', 'in', ['ACTIVE', 'PAUSED'])
    .where('expiresAt', '<=', Timestamp.fromDate(at))
    .orderBy('expiresAt')
    .select('studyId', 'dataUseGate', 'expiresAt')
    .limit(PAGE);
  const result = { ended: 0, failed: 0 };
  for (let page = await due.get(); !page.empty; page = await due.startAfter(page.docs.at(-1)!).get()) {
    for (const doc of page.docs) {
      // A blocked session belongs to the withdrawal that blocked it.
      if (doc.get('studyId') !== env.STUDY_ID || doc.get('dataUseGate') === 'BLOCKED') continue;
      try {
        if ((await expireSession(db, doc.id, at, newId('ssv'))).ended) result.ended++;
      } catch {
        result.failed++;
      }
    }
    if (page.size < PAGE) break;
  }
  return result;
}

/** The study worker: the sweep route and nothing else. */
export function createStudyWorker(deps: StudyWorkerDeps): Hono {
  const app = new Hono();
  app.post(PATH, async (c) => {
    const token = /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '')?.[1];
    if (!token) return c.json({ code: 'UNAUTHENTICATED' }, 401);
    // Cloud Scheduler signs for this service's own URL. Behind Cloud Run the request arrives as http.
    const origin = `https://${new URL(c.req.url).host}`;
    const claims = await deps.verifyToken(token, [origin, `${origin}${PATH}`]).catch(() => null);
    if (!claims) return c.json({ code: 'UNAUTHENTICATED' }, 401);
    const scheduler = `study-scheduler@${deps.env.STUDY_PROJECT_ID}.iam.gserviceaccount.com`;
    if (claims.email !== scheduler || !claims.email_verified) return c.json({ code: 'FORBIDDEN' }, 403);

    const result = await sweep(deps);
    deps.log({ route: PATH, ...result });
    // A failure answers 500 so the scheduler retries; what already ended is skipped then.
    return c.json(result, result.failed > 0 ? 500 : 200);
  });
  return app;
}
