import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  consentRecords,
  exportJobs,
  participantCodes,
  sessions,
  studyCounters,
  tombstones,
  withdrawalRequests,
} from '@logina/db/study';
import { studyFirestore } from '@logina/test-utils';
import { getApp } from 'firebase-admin/app';
import type { DocumentReference } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeHmac, normaliseCode } from '../../../apps/api/src/study/codes.js';
import { HMAC_KEY, NOW, studyHarness, VERSION } from '../../../apps/api/test/study/helpers.js';
import { analysisId } from '../../study/analysis-id.js';
import { debriefLookup } from '../../study/debrief-lookup.js';
import { exportStudy } from '../../study/export.js';
import { withdraw, type WithdrawDeps } from '../../study/withdraw.js';
import { participant, removeLeftovers, type App, type Participant } from './participant.js';

const harness = studyHarness();
const EXPORT_KEY = Buffer.alloc(32, 7);
const env = {
  STUDY_PROJECT_ID: 'logina-research',
  STUDY_DATABASE_ID: 'study-test',
  STUDY_IDENTITY_DATABASE_ID: 'study-identity-test',
  STUDY_CODE_HMAC_SECRET: HMAC_KEY.toString('base64'),
  STUDY_EXPORT_HMAC_SECRET: EXPORT_KEY.toString('base64'),
  STUDY_EXPORT_BUCKET: 'logina-research-test',
};
const hmacOf = (code: string) => codeHmac(normaliseCode(code)!, HMAC_KEY);
const dir = mkdtempSync(join(tmpdir(), 'study-withdraw-'));
const people: Participant[] = [];
const exportIds: string[] = [];
let api: App;

const newPerson = async (decision: 'ACCEPTED' | 'DECLINED' = 'ACCEPTED') => {
  const person = await participant(harness, api, decision);
  people.push(person);
  return person;
};

const run = async (code: string, deps: Partial<WithdrawDeps> = {}, flags = ['--confirm']) => {
  const deletedUsers: string[] = [];
  const lines: string[] = [];
  const result = await withdraw(['--code', code, '--channel', 'email', '--operator', 'test', ...flags], env, (line) => lines.push(line), {
    deleteAuthUser: async (uid) => void deletedUsers.push(uid),
    ...deps,
  });
  return { result, deletedUsers, lines };
};

/** Every document at or under a reference. */
async function documentsUnder(ref: DocumentReference): Promise<string[]> {
  const found = (await ref.get()).exists ? [ref.path] : [];
  for (const collection of await ref.listCollections()) {
    for (const child of await collection.listDocuments()) found.push(...(await documentsUnder(child)));
  }
  return found;
}
const identitiesOf = async (sessionId: string) =>
  (await studyFirestore().identityDb.collection('sessionIdentities').where('sessionId', '==', sessionId).get()).size;

beforeAll(() => {
  api = harness.makeApp();
});

afterAll(async () => {
  const { db } = studyFirestore();
  for (const id of exportIds) await db.recursiveDelete(exportJobs.ref(db, id));
  if (exportIds.length) await getStorage(getApp('study-export-logina-research')).bucket(env.STUDY_EXPORT_BUCKET).deleteFiles({ prefix: `exports/${harness.studyId}/` });
  await removeLeftovers(harness.studyId, people, hmacOf);
  rmSync(dir, { recursive: true, force: true });
}, 120_000);

describe('study:withdraw', () => {
  it('B-11.5 a wrong check character is refused before any lookup', async () => {
    const person = await newPerson();
    const wrong = person.code.slice(0, -1) + (person.code.endsWith('A') ? 'B' : 'A');
    await expect(run(wrong)).rejects.toThrow('check character');
    await expect(debriefLookup(['--code', wrong, '--operator', 'test'], env, () => {})).rejects.toThrow('check character');
    expect((await sessions.get(studyFirestore().db, [person.sessionId]))!.dataUseGate).toBe('OPEN');
  }, 60_000);

  it('B-11.1 withdraw blocks the session (403 on the next participant call) before deleting anything', async () => {
    const person = await newPerson();
    let checked = false;
    const { result } = await run(person.code, {
      afterBlock: async () => {
        const epoch = randomUUID();
        const res = await harness.send(api, 'POST', '/events/batch', person.uid, {
          batchId: randomUUID(),
          sequenceEpochId: epoch,
          lastAllocatedSequence: 4,
          events: [
            {
              eventId: randomUUID(),
              schemaVersion: '0.2',
              attemptId: person.attemptId,
              phase: 'INITIAL',
              sequenceEpochId: epoch,
              sequenceNumber: 4,
              clockSegmentId: randomUUID(),
              clientTimestamp: NOW.toISOString(),
              elapsedMs: 1,
              eventType: 'CONFIDENCE_SELECTED',
              payload: { previousValue: null, value: 2 },
            },
          ],
        });
        expect([res.status, ((await res.json()) as { code: string }).code]).toEqual([403, 'SESSION_BLOCKED']);
        expect((await documentsUnder(sessions.ref(studyFirestore().db, person.sessionId))).length).toBeGreaterThan(5);
        expect(await identitiesOf(person.sessionId)).toBe(1);
        checked = true;
      },
    });
    expect(checked).toBe(true);
    expect(result!.status).toBe('COMPLETED');
  }, 90_000);

  it('B-11.2 after withdrawal no document under the session or its identity remains, except consent records, the code HMAC and the tombstone', async () => {
    const person = await newPerson();
    const { db, identityDb } = studyFirestore();
    const seq = (await studyCounters.get(db, [harness.studyId]))?.withdrawalSeq ?? 0;

    const dry = await run(person.code, {}, []);
    expect([dry.result, dry.deletedUsers]).toEqual([null, []]);
    expect((await sessions.get(db, [person.sessionId]))!.dataUseGate).toBe('OPEN');

    const { result, deletedUsers, lines } = await run(person.code);
    expect(result).toMatchObject({ status: 'COMPLETED', withdrawalSeq: seq + 1 });
    expect(Object.values(result!.perTarget)).not.toContain('FAILED');
    expect(result!.perTarget).toMatchObject({ clientEvents: 'DELETED', attempts: 'DELETED', sessionIdentities: 'DELETED', authUser: 'DELETED' });
    expect(deletedUsers).toEqual([person.uid]);
    expect(await documentsUnder(sessions.ref(db, person.sessionId))).toEqual([]);
    expect(await identitiesOf(person.sessionId)).toBe(0);

    expect(await consentRecords.get(identityDb, [person.sessionId, 'A'])).not.toBeNull();
    expect(await consentRecords.get(identityDb, [person.sessionId, 'B'])).not.toBeNull();
    expect((await participantCodes.get(identityDb, [hmacOf(person.code)]))!.withdrawnAt).not.toBeNull();
    expect(await tombstones.get(db, [person.sessionId])).toMatchObject({ withdrawalSeq: seq + 1 });
    expect((await withdrawalRequests.get(identityDb, [result!.requestId]))!.status).toBe('COMPLETED');

    const audit = (await identityDb.collection('studyAudit').where('studyId', '==', harness.studyId).get()).docs.map((d) => d.data());
    const written = [...lines, JSON.stringify(audit)].join('\n');
    for (const secret of [person.code, person.sessionId, person.uid]) expect(written).not.toContain(secret);

    // Running it again changes nothing.
    const again = await run(person.code);
    expect(again.result).toMatchObject({ requestId: result!.requestId, status: 'COMPLETED', withdrawalSeq: seq + 1 });
  }, 90_000);

  it('B-11.3 an interrupted withdrawal is PARTIAL and a rerun completes it', async () => {
    const person = await newPerson();
    const failed = await run(person.code, {
      deleteAuthUser: async () => {
        throw new Error('auth is down');
      },
    });
    expect(failed.result).toMatchObject({ status: 'PARTIAL', completedAt: null });
    expect(failed.result!.perTarget).toMatchObject({ authUser: 'FAILED', sessionIdentities: 'PENDING', studySessions: 'PENDING' });
    // What is left to find the user by.
    expect(await identitiesOf(person.sessionId)).toBe(1);

    const rerun = await run(person.code);
    expect(rerun.result).toMatchObject({ requestId: failed.result!.requestId, status: 'COMPLETED' });
    expect(rerun.deletedUsers).toEqual([person.uid]);
    expect(await identitiesOf(person.sessionId)).toBe(0);
    expect(await documentsUnder(sessions.ref(studyFirestore().db, person.sessionId))).toEqual([]);

    const crashed = await newPerson();
    await expect(
      run(crashed.code, {
        afterBlock: async () => {
          throw new Error('the laptop slept');
        },
      }),
    ).rejects.toThrow('slept');
    expect((await run(crashed.code)).result!.status).toBe('COMPLETED');
  }, 120_000);

  it('B-11.4 exports that included the session are listed as affected', async () => {
    const person = await newPerson();
    const path = join(dir, 'request.json');
    writeFileSync(
      path,
      JSON.stringify({
        studyId: harness.studyId,
        studyVersion: VERSION,
        cutoff: new Date(NOW.getTime() + 86_400_000).toISOString(),
        recipientClass: 'CUSTODIAN',
        recipients: ['test'],
        files: ['sessions.jsonl'],
        synthetic: true,
      }),
    );
    const { exportId } = await exportStudy(['--request', path, '--operator', 'test', '--confirm', '--ignore-window'], env, () => {});
    exportIds.push(exportId!);
    const listed = await exportJobs.ref(studyFirestore().db, exportId!).collection('included').get();
    expect(listed.docs.map((d) => d.id)).toContain(analysisId(EXPORT_KEY, 'session', person.sessionId));

    expect((await run(person.code)).result!.affectedExports).toEqual([exportId]);
  }, 90_000);
});

describe('study:debrief-lookup', () => {
  it('B-11.6 debrief lookup prints delivered challenges and corrections and writes nothing but the audit line', async () => {
    const person = await newPerson();
    const { db, identityDb } = studyFirestore();
    const audits = async () => (await identityDb.collection('studyAudit').where('studyId', '==', harness.studyId).get()).size;
    const touched = async () => (await sessions.ref(db, person.sessionId).get()).updateTime!.toMillis();
    const before = { audits: await audits(), touched: await touched(), documents: await documentsUnder(sessions.ref(db, person.sessionId)) };

    const lines: string[] = [];
    const result = await debriefLookup(['--code', person.code.toLowerCase(), '--operator', 'test'], env, (line) => lines.push(line));
    expect(result.found).toBe(true);
    expect(result.items).toHaveLength(1);
    const [item] = result.items;
    expect(lines.join('\n')).toContain(item!.deliveredChallenge);
    expect(lines.join('\n')).toContain(item!.correction);
    expect({ audits: await audits(), touched: await touched(), documents: await documentsUnder(sessions.ref(db, person.sessionId)) }).toEqual({
      ...before,
      audits: before.audits + 1,
    });

    await run(person.code);
    expect(await debriefLookup(['--code', person.code, '--operator', 'test'], env, () => {})).toEqual({ found: false, items: [] });
  }, 90_000);
});
