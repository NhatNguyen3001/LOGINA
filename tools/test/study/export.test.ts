import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { consentRecords, exportJobs, runStudyTx, sessions, studyCounters } from '@logina/db/study';
import { studyFirestore } from '@logina/test-utils';
import { getApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NOW, studyHarness, VERSION } from '../../../apps/api/test/study/helpers.js';
import { analysisId } from '../../study/analysis-id.js';
import { TABLES } from '../../study/export/columns.js';
import { exportStudy, type ExportHooks } from '../../study/export.js';
import { inArrivalOrder } from '../../study/export/read.js';
import { participant, type Participant } from './participant.js';

const harness = studyHarness();
const { makeApp } = harness;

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

let people: Participant[] = [];
let files: Map<string, string>;

beforeAll(async () => {
  const api = makeApp();
  people = [];
  for (const decision of ['ACCEPTED', 'DECLINED', 'PENDING'] as const) people.push(await participant(harness, api, decision));
  const first = await runExport();
  files = await download(first.exportId!);
}, 180_000);

afterAll(async () => {
  const { db, identityDb } = studyFirestore();
  for (const doc of (await identityDb.collection('studyAudit').where('studyId', '==', harness.studyId).get()).docs) await doc.ref.delete();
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
    expect(report.reconciliation).toEqual({
      commitsReplayed: 1,
      commitsMismatched: 0,
      consentRecordsChecked: 3,
      consentMismatches: [],
      consentMismatchesExcluded: 0,
      scoreMismatches: [],
    });
  });

  it('B-10.6 without --ignore-window nothing is eligible yet, and a dry run writes nothing', async () => {
    // The window is measured against the real clock, so these sessions have to end now, not at the fixed test time.
    const { db } = studyFirestore();
    const refs = people.map((person) => sessions.ref(db, person.sessionId));
    const ended = await Promise.all(refs.map(async (ref) => (await ref.get()).get('endedAt')));
    await Promise.all(refs.map((ref) => ref.update({ endedAt: new Date() })));
    try {
      const dry = await runExport({ cutoff: new Date(Date.now() + 86_400_000).toISOString() }, {}, []);
      expect(dry.exportId).toBeNull();
      expect(dry.lines.join('\n')).toContain('"windowOpen":3');
    } finally {
      await Promise.all(refs.map((ref, index) => ref.update({ endedAt: ended[index] })));
    }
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

  it('B-10.2 client events are ordered by arrival, not by their random document IDs', () => {
    const event = (sequenceEpochId: string, receivedAt: string, sequenceNumber: number) => ({ sequenceEpochId, receivedAt, sequenceNumber, clientTimestamp: receivedAt });
    const second = event('0000', '2026-12-14T08:00:05.000Z', 1);
    const first = event('ffff', '2026-12-14T08:00:01.000Z', 2);
    expect(inArrivalOrder([second, first])).toEqual([first, second]);
  });

  it('B-10.6 a stored score that differs from the commit is recomputed and reported', async () => {
    const { db } = studyFirestore();
    const [accepted] = people;
    const ref = db.doc(`studySessions/${accepted!.sessionId}/attempts/${accepted!.attemptId}`);
    const score = (await ref.get()).get('initialScore') as { correct: boolean };
    await ref.update({ initialScore: { ...score, correct: !score.correct } });
    try {
      const result = await download((await runExport()).exportId!);
      const attemptId = analysisId(KEY, 'attempt', accepted!.attemptId);
      expect(JSON.parse(result.get('quality_report.json')!).reconciliation.scoreMismatches).toEqual([
        { analysis_attempt_id: attemptId, phase: 'INITIAL' },
      ]);
      const attempt = jsonl(result.get('attempts.jsonl')!).find((a) => a.analysis_attempt_id === attemptId)!;
      expect((attempt.initial as { score: unknown }).score).toEqual(score);
    } finally {
      await ref.update({ initialScore: score });
    }
  }, 60_000);

  it('B-10.6 an excluded session whose Form B was only half saved is reported', async () => {
    const { identityDb } = studyFirestore();
    const pending = people[2]!;
    const ref = consentRecords.ref(identityDb, pending.sessionId, 'B');
    const formA = (await consentRecords.get(identityDb, [pending.sessionId, 'A']))!;
    await ref.set({ ...formA, form: 'B', decision: 'ACCEPTED' });
    try {
      const result = await runExport();
      expect(result.manifest!.excluded.formBNotAccepted).toBe(2);
      const id = analysisId(KEY, 'session', pending.sessionId);
      const report = (await download(result.exportId!)).get('quality_report.json')!;
      expect(JSON.parse(report).reconciliation).toMatchObject({ consentMismatches: [], consentMismatchesExcluded: 1 });
      // Named to the custodian, never in a file that recipients get.
      expect(report).not.toContain(id);
      expect(result.lines.join('\n')).toContain(id);
    } finally {
      await ref.delete();
    }
  }, 60_000);

  it('B-10.3 a tail reported only after the session ended is a gap', async () => {
    const { db } = studyFirestore();
    const ref = sessions.ref(db, people[0]!.sessionId);
    const { events } = (await sessions.get(db, [people[0]!.sessionId]))!;
    const [epoch, mark] = Object.entries(events.lastAllocatedSequence)[0]!;
    await ref.update({ events: { ...events, reportedAfterEnd: { [epoch]: mark + 5 } } });
    try {
      const result = await download((await runExport()).exportId!);
      expect(jsonl(result.get('sessions.jsonl')!)[0]!.flags).toContain('SEQUENCE_GAP');
    } finally {
      await ref.update({ events });
    }
  }, 60_000);

  it('B-10.8 a withdrawal while the files are uploading restarts the export', async () => {
    const { db } = studyFirestore();
    const [accepted] = people;
    const seen: number[] = [];
    try {
      const result = await runExport(
        {},
        {
          afterUpload: async (attempt) => {
            seen.push(attempt);
            if (attempt > 1) return;
            await sessions.ref(db, accepted!.sessionId).update({ dataUseGate: 'BLOCKED' });
            await runStudyTx(db, async (tx) => studyCounters.set(tx, db, [harness.studyId], { withdrawalSeq: 1 }));
          },
        },
      );
      expect(seen).toEqual([1, 2]);
      expect((await download(result.exportId!)).get('sessions.jsonl')).toBe('');
    } finally {
      await sessions.ref(db, accepted!.sessionId).update({ dataUseGate: 'OPEN' });
      await studyCounters.ref(db, harness.studyId).delete();
    }
  }, 60_000);

  it('B-10.8 a withdrawal during the export trips the fence and the export restarts', async () => {
    const { db } = studyFirestore();
    const [accepted] = people;
    const seen: number[] = [];
    const result = await runExport(
      {},
      {
        beforeFence: async (attempt, exportId) => {
          seen.push(attempt);
          const listed = await exportJobs.ref(db, exportId).collection('included').get();
          // Listed before the fence: a withdrawal from here on finds this export.
          expect(listed.size).toBe(attempt === 1 ? 1 : 0);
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
