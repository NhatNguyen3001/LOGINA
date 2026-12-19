import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChallengeRes, SessionRes, TaskRes } from '@logina/contracts/study';
import { exportJobs, runStudyTx, sessions, studyCounters } from '@logina/db/study';
import { studyFirestore } from '@logina/test-utils';
import { getApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, NOW, studyHarness, VERSION } from '../../../apps/api/test/study/helpers.js';
import { analysisId } from '../../study/analysis-id.js';
import { TABLES } from '../../study/export/columns.js';
import { exportStudy, type ExportHooks } from '../../study/export.js';

const harness = studyHarness();
const { makeApp, newSession, send, get } = harness;
type App = ReturnType<typeof makeApp>;

const BUCKET = 'logina-research-test';
const KEY = randomBytes(32);
const dir = mkdtempSync(join(tmpdir(), 'study-export-'));
const exportIds: string[] = [];

const env = {
  STUDY_PROJECT_ID: 'logina-research',
  STUDY_DATABASE_ID: 'study-test',
  STUDY_IDENTITY_DATABASE_ID: 'study-identity-test',
  STUDY_EXPORT_BUCKET: BUCKET,
  STUDY_EXPORT_HMAC_SECRET: KEY.toString('base64'),
};
const FILES = [...Object.keys(TABLES), 'content.json', 'data_dictionary.json', 'quality_report.json'];

async function runExport(changes: Record<string, unknown> = {}, hooks: ExportHooks = {}, flags = ['--confirm', '--ignore-window']) {
  const path = join(dir, `${randomUUID()}.json`);
  const request = {
    studyId: harness.studyId,
    studyVersion: VERSION,
    // The test clock is fixed; anything that ended before this is a candidate.
    cutoff: new Date(NOW.getTime() + 86_400_000).toISOString(),
    recipientClass: 'CUSTODIAN',
    recipients: ['test'],
    files: FILES,
    synthetic: true,
    ...changes,
  };
  writeFileSync(path, JSON.stringify(request));
  const lines: string[] = [];
  const result = await exportStudy(['--request', path, '--operator', 'test', ...flags], env, (line) => lines.push(line), hooks);
  if (result.exportId) exportIds.push(result.exportId);
  return { ...result, lines };
}

// The app the CLI initialised.
const bucket = () => getStorage(getApp('study-export-logina-research')).bucket(BUCKET);
async function download(exportId: string) {
  const [files] = await bucket().getFiles({ prefix: `exports/${harness.studyId}/${exportId}/` });
  return new Map(await Promise.all(files.map(async (f) => [f.name.split('/').at(-1)!, (await f.download())[0].toString('utf8')] as const)));
}
const jsonl = (text: string) => text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);

const EPOCH = randomUUID();
const SEGMENT = randomUUID();
const actionTime = (lastAllocatedSequence: number) => ({
  clockSegmentId: SEGMENT,
  elapsedMs: 9000,
  clientTimestamp: new Date(NOW.getTime() + 9000).toISOString(),
  sequenceEpochId: EPOCH,
  lastAllocatedSequence,
});
const post = async (api: App, uid: string, path: string, body: unknown) => {
  const res = await send(api, 'POST', path, uid, body, { 'Idempotency-Key': randomUUID() });
  expect(res.status, `${path} ${await res.clone().text()}`).toBe(200);
  return res.json();
};
const viewOf = async (api: App, uid: string) => SessionRes.parse(await (await get(api, '/session', uid)).json()).session;
const taskOf = async (api: App, uid: string) => TaskRes.parse(await (await get(api, '/tasks/current', uid)).json());

/** Starts, locks the first challenged Q1, sees the challenge, exits and decides (or not) on Form B. */
async function participant(api: App, decision: 'ACCEPTED' | 'DECLINED' | 'PENDING') {
  const created = await newSession(api);
  const { uid } = created;
  await post(api, uid, '/session/start', { baseVersion: 1, codeSavedConfirmed: true });
  for (;;) {
    const { session, question } = await taskOf(api, uid);
    const { attemptId } = question;
    const stored = await studyFirestore().db.doc(`studySessions/${session.sessionId}/attempts/${attemptId}`).get();
    if (stored.get('conditionReservation') !== 'NONE' && question.interaction.type === 'Q1') break;
    await post(api, uid, '/tasks/current/skip', { baseVersion: session.stateVersion, attemptId, actionTime: actionTime(0), pendingEvents: [] });
  }
  const { session, question } = await taskOf(api, uid);
  const { attemptId } = question;
  if (question.interaction.type !== 'Q1') throw new Error('expected Q1');
  const optionId = question.interaction.options[0]!.id;
  const event = (sequenceNumber: number, phase: string, eventType: string, payload: unknown) => ({
    eventId: randomUUID(),
    schemaVersion: '0.2',
    attemptId,
    phase,
    sequenceEpochId: EPOCH,
    sequenceNumber,
    clockSegmentId: SEGMENT,
    clientTimestamp: new Date(NOW.getTime() + sequenceNumber * 1000).toISOString(),
    elapsedMs: sequenceNumber * 1000,
    eventType,
    payload,
  });
  await post(api, uid, '/tasks/current/lock', {
    baseVersion: session.stateVersion,
    attemptId,
    answer: { type: 'Q1', optionId },
    confidence: 2,
    actionTime: actionTime(2),
    pendingEvents: [
      event(1, 'INITIAL', 'TASK_DISPLAYED', { displayOrdinal: 1, evidenceLoadMs: 1, assetsFailed: 0 }),
      event(2, 'INITIAL', 'ANSWER_SELECTED', { previousOptionId: null, optionId }),
    ],
  });
  const { challenge } = ChallengeRes.parse(await post(api, uid, '/tasks/current/challenge', { attemptId }));
  const res = await send(api, 'POST', '/events/batch', uid, {
    batchId: randomUUID(),
    sequenceEpochId: EPOCH,
    lastAllocatedSequence: 3,
    events: [event(3, 'RECONSIDERATION', 'CHALLENGE_DISPLAYED', { assignmentId: challenge.assignmentId, displayOrdinal: 1 })],
  });
  expect(res.status).toBe(200);
  const view = await viewOf(api, uid);
  await post(api, uid, '/session/exit', { baseVersion: view.stateVersion, actionTime: actionTime(3), pendingEvents: [] });
  if (decision !== 'PENDING') {
    const { stateVersion } = await viewOf(api, uid);
    await post(api, uid, '/debrief/acknowledge', { baseVersion: stateVersion, debriefVersion: fixture.config.versions.debrief });
    const form = await viewOf(api, uid);
    const acknowledgements = decision === 'ACCEPTED' ? Object.fromEntries(fixture.texts.formB.statements.map((s) => [s.id, true])) : {};
    await post(api, uid, '/consent/final', { baseVersion: form.stateVersion, consentVersion: fixture.texts.formB.version, decision, acknowledgements });
  }
  return { uid, sessionId: created.session.sessionId, attemptId, code: created.participantCode, assignmentId: challenge.assignmentId };
}

let people: Awaited<ReturnType<typeof participant>>[] = [];
let files: Map<string, string>;

beforeAll(async () => {
  const api = makeApp();
  people = [];
  for (const decision of ['ACCEPTED', 'DECLINED', 'PENDING'] as const) people.push(await participant(api, decision));
  const first = await runExport();
  files = await download(first.exportId!);
}, 180_000);

afterAll(async () => {
  const { db } = studyFirestore();
  for (const id of exportIds) await db.recursiveDelete(exportJobs.ref(db, id));
  await studyCounters.ref(db, harness.studyId).delete();
  await bucket().deleteFiles({ prefix: `exports/${harness.studyId}/` });
  rmSync(dir, { recursive: true, force: true });
}, 120_000);

describe('study export', () => {
  it('B-10.5 analysis IDs are stable across runs and contain no raw ID', () => {
    const raw = 'sse_01JFSYNTHET1C0000000000001';
    const id = analysisId(KEY, 'session', raw);
    expect(id).toBe(analysisId(KEY, 'session', raw));
    expect(id).toMatch(/^[a-z2-7]{26}$/);
    expect(id).not.toBe(analysisId(KEY, 'attempt', raw));
    expect(id).not.toBe(analysisId(randomBytes(32), 'session', raw));
  });

  it('B-10.6 an export of three synthetic sessions (accepted, declined, pending) includes one and reports two excluded', () => {
    const [accepted] = people;
    const manifest = JSON.parse(files.get('manifest.json')!);
    expect(manifest.excluded).toEqual({ notEnded: 0, formBNotAccepted: 2, withdrawn: 0, synthetic: 0, windowOpen: 0 });
    expect(jsonl(files.get('sessions.jsonl')!).map((r) => r.analysis_session_id)).toEqual([analysisId(KEY, 'session', accepted!.sessionId)]);
    for (const file of FILES) expect(manifest.sha256[file]).toBe(createHash('sha256').update(files.get(file)!).digest('hex'));
    expect(manifest.publishedAt).not.toBeNull();

    const id = analysisId(KEY, 'attempt', accepted!.attemptId);
    const attempt = jsonl(files.get('attempts.jsonl')!).find((a) => a.analysis_attempt_id === id)!;
    expect(attempt).toMatchObject({ exposure_status: 'DISPLAYED', outcome: 'INCOMPLETE', flags: { initial: [], reconsideration: [] } });
    const report = JSON.parse(files.get('quality_report.json')!);
    expect(report.reconciliation).toEqual({ commitsReplayed: 1, commitsMismatched: 0, consentRecordsChecked: 1, consentRecordsMismatched: 0 });
  });

  it('B-10.6 without --ignore-window nothing is eligible yet, and a dry run writes nothing', async () => {
    const dry = await runExport({}, {}, []);
    expect(dry.exportId).toBeNull();
    expect(dry.lines.join('\n')).toContain('"windowOpen":3');
    await expect(runExport({ synthetic: false })).rejects.toThrow('--ignore-window is only for synthetic exports.');
    await expect(runExport({ synthetic: false }, {}, [])).rejects.toThrow('synthetic study');
  }, 60_000);

  it('B-10.7 no export file contains a participant code, uid or sse_/sat_ ID', () => {
    const everything = [...files.values()].join('\n');
    for (const person of people) {
      for (const secret of [person.code, person.code.replaceAll('-', ''), person.uid, person.sessionId, person.assignmentId]) {
        expect(everything).not.toContain(secret);
      }
    }
    expect(everything).not.toMatch(/(sse|sat|sca|ssv)_[0-9A-Z]{26}/);
    expect(jsonl(files.get('client_events.jsonl')!)).toHaveLength(3);
  });

  it('B-10.9 data_dictionary.json has an entry for every column of every file', () => {
    const dictionary = JSON.parse(files.get('data_dictionary.json')!) as Array<{ file: string; column: string }>;
    for (const file of Object.keys(TABLES)) {
      const text = files.get(file)!;
      const written = file.endsWith('.csv') ? text.split('\n')[0]!.split(',') : [...new Set(jsonl(text).flatMap((row) => Object.keys(row)))];
      const described = dictionary.filter((d) => d.file === file).map((d) => d.column);
      expect(described.length).toBeGreaterThan(0);
      if (written.length > 0) expect(written).toEqual(described);
    }
  });

  it('B-10.8 a withdrawal during the export trips the fence and the export restarts', async () => {
    const { db } = studyFirestore();
    const [accepted] = people;
    const seen: number[] = [];
    const result = await runExport(
      {},
      {
        beforeFence: async (attempt) => {
          seen.push(attempt);
          if (attempt > 1) return;
          await sessions.ref(db, accepted!.sessionId).update({ dataUseGate: 'BLOCKED' });
          await runStudyTx(db, async (tx) => studyCounters.set(tx, db, [harness.studyId], { withdrawalSeq: 1 }));
        },
      },
    );
    expect(seen).toEqual([1, 2]);
    expect(result.manifest).toMatchObject({ maxWithdrawalSeq: 1, excluded: { withdrawn: 1, formBNotAccepted: 2 } });
    expect((await download(result.exportId!)).get('sessions.jsonl')).toBe('');
  }, 60_000);
});
