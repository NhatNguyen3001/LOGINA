import { randomUUID } from 'node:crypto';
import { SessionRes, TaskRes } from '@logina/contracts/study';
import { paths } from '@logina/db/study';
import { studyFirestore } from '@logina/test-utils';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { NOW, studyHarness } from './helpers.js';

const harness = studyHarness();
const { makeApp, newSession, send, get } = harness;
type App = ReturnType<typeof makeApp>;

const EPOCH = randomUUID();
const actionTime = { clockSegmentId: EPOCH, elapsedMs: 1, clientTimestamp: NOW.toISOString(), sequenceEpochId: EPOCH, lastAllocatedSequence: 0 };
const post = (api: App, uid: string, path: string, body: unknown, key: string = randomUUID()) =>
  send(api, 'POST', path, uid, body, { 'Idempotency-Key': key });
const viewOf = async (api: App, uid: string) => SessionRes.parse(await (await get(api, '/session', uid)).json()).session;

/** A participant on a challenged Q1, with the body that locks or submits it. */
async function onChallengedQ1(api: App) {
  const { uid, session } = await newSession(api);
  expect((await post(api, uid, '/session/start', { baseVersion: 1, codeSavedConfirmed: true })).status).toBe(200);
  for (;;) {
    const task = TaskRes.parse(await (await get(api, '/tasks/current', uid)).json());
    const { attemptId, interaction } = task.question;
    const attempt = await studyFirestore().db.doc(paths.attempt(session.sessionId, attemptId)).get();
    const base = { attemptId, actionTime, pendingEvents: [] };
    if (attempt.get('conditionReservation') !== 'NONE' && interaction.type === 'Q1') {
      const body = async () => ({
        ...base,
        baseVersion: (await viewOf(api, uid)).stateVersion,
        answer: { type: 'Q1', optionId: interaction.options[0]!.id },
        confidence: 2,
      });
      return { uid, sessionId: session.sessionId, attemptId, body };
    }
    await post(api, uid, '/tasks/current/skip', { ...base, baseVersion: task.session.stateVersion });
  }
}
const commitsOf = async (sessionId: string, attemptId: string) =>
  (await studyFirestore().db.collection(`${paths.attempt(sessionId, attemptId)}/commits`).get()).docs.map((d) => d.id).sort();

/** Fails the first transaction that writes, after its work and before its commit, as contention does. */
function contended(db: Firestore) {
  const faults = { thrown: 0 };
  const proxy = new Proxy(db, {
    get(target, property) {
      if (property === 'runTransaction') {
        return (work: (tx: Transaction) => Promise<unknown>) =>
          target.runTransaction(async (tx) => {
            const result = await work(tx);
            if (faults.thrown++ === 0) throw Object.assign(new Error('Too much contention on these documents.'), { code: 10 });
            return result;
          });
      }
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { db: proxy, faults };
}

describe('recovery', () => {
  it('B-11.8 recovery: a lock whose response is lost is retried with the same key and gives one commit', async () => {
    const api = makeApp();
    const { uid, sessionId, attemptId, body } = await onChallengedQ1(api);
    const request = await body();
    const key = randomUUID();
    // The response never reaches the browser.
    await post(api, uid, '/tasks/current/lock', request, key);
    const locked = await viewOf(api, uid);

    const retry = await post(api, uid, '/tasks/current/lock', request, key);
    expect([retry.status, retry.headers.get('Idempotent-Replay')]).toEqual([200, 'true']);
    expect(await viewOf(api, uid)).toEqual(locked);
    expect(await commitsOf(sessionId, attemptId)).toEqual(['INITIAL']);
  }, 60_000);

  it('B-11.9 recovery: a Firestore contention error during submit is retried and leaves one FINAL commit', async () => {
    const api = makeApp();
    const { uid, sessionId, attemptId, body } = await onChallengedQ1(api);
    await post(api, uid, '/tasks/current/lock', await body());
    expect((await post(api, uid, '/tasks/current/challenge', { attemptId })).status).toBe(200);

    const { db, faults } = contended(studyFirestore().db);
    const res = await post(makeApp({ db }), uid, '/tasks/current/submit', await body());
    expect(res.status).toBe(200);
    expect(faults.thrown).toBeGreaterThan(1);
    expect(await commitsOf(sessionId, attemptId)).toEqual(['FINAL', 'INITIAL']);
    const events = await studyFirestore().db.collection(`${paths.session(sessionId)}/serverEvents`).where('eventType', '==', 'FINAL_ANSWER_SUBMITTED').get();
    expect(events.size).toBe(1);
  }, 60_000);
});
