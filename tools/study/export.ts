import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ExportRequest, STUDY_CONTRACTS_VERSION, type ExportFile, type ExportManifest } from '@logina/contracts/study/internal';
import { newId } from '@logina/db';
import {
  consentRecords,
  exportJobs,
  fromStored,
  includedSessions,
  runStudyTx,
  sessions,
  StoredSession,
  studyAudit,
  studyCounters,
  tombstones,
  type StoredExportJob,
} from '@logina/db/study';
import { deriveDataUse } from '@logina/domain/study';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { analysisId } from './analysis-id.js';
import { sessionRows } from './export/build.js';
import { dictionary, TABLES, writeTable, type Row, type Table } from './export/columns.js';
import { readContent, readSession, type SessionData } from './export/read.js';

/**
 * Custodian CLI: `pnpm study:export --request req.json --operator <name> --confirm [--ignore-window]`.
 * Without --confirm it reads, counts and writes nothing (DATABASE-SCHEMA section 6).
 */

const PROJECTS = ['logina-research'];
const ATTEMPTS = 3;
const WRITES = 400;
const SESSIONS_AT_ONCE = 10;

export interface ExportResult {
  exportId: string | null;
  manifest: ExportManifest | null;
}

export interface ExportHooks {
  /** Test seam: runs after the files are computed and before the fence. */
  beforeFence?: (attempt: number, exportId: string) => Promise<void>;
  /** Test seam: runs after the files are uploaded and before the second fence. */
  afterUpload?: (attempt: number, exportId: string) => Promise<void>;
}

const EXCLUSIONS = {
  NOT_ENDED: 'notEnded',
  EXCLUDED_NO_FORM_B: 'formBNotAccepted',
  EXCLUDED_WITHDRAWN: 'withdrawn',
  SYNTHETIC_ONLY: 'synthetic',
  RESTRICTED_WINDOW_OPEN: 'windowOpen',
} as const;

export async function exportStudy(
  argv: string[],
  env: Record<string, string | undefined>,
  log: (line: string) => void,
  hooks: ExportHooks = {},
): Promise<ExportResult> {
  const { values } = parseArgs({
    args: argv,
    options: {
      request: { type: 'string' },
      operator: { type: 'string' },
      confirm: { type: 'boolean', default: false },
      'ignore-window': { type: 'boolean', default: false },
    },
  });
  const need = (name: string, value: string | undefined) => {
    if (!value) throw new Error(`${name} is required.`);
    return value;
  };
  const projectId = need('STUDY_PROJECT_ID', env.STUDY_PROJECT_ID);
  if (!PROJECTS.includes(projectId)) throw new Error(`STUDY_PROJECT_ID ${projectId} is not an allowed study project.`);
  const databaseId = need('STUDY_DATABASE_ID', env.STUDY_DATABASE_ID);
  const identityDatabaseId = need('STUDY_IDENTITY_DATABASE_ID', env.STUDY_IDENTITY_DATABASE_ID);
  const bucketName = need('STUDY_EXPORT_BUCKET', env.STUDY_EXPORT_BUCKET);
  const key = Buffer.from(need('STUDY_EXPORT_HMAC_SECRET', env.STUDY_EXPORT_HMAC_SECRET), 'base64');
  if (key.length < 32) throw new Error('STUDY_EXPORT_HMAC_SECRET must be at least 32 bytes, base64.');
  const threshold = (name: string, fallback: number) => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number of milliseconds.`);
    return value;
  };
  const thresholds = {
    clockDriftMs: threshold('STUDY_CLOCK_DRIFT_MS', 2000),
    anomalyFastMs: threshold('STUDY_ANOMALY_FAST_MS', 3000),
  };
  const request = ExportRequest.parse(JSON.parse(readFileSync(need('--request', values.request), 'utf8')));
  if (values['ignore-window'] && !request.synthetic) throw new Error('--ignore-window is only for synthetic exports.');
  const operator = values.confirm ? need('--operator', values.operator) : '';

  const appName = `study-export-${projectId}`;
  const app =
    getApps().find((candidate) => candidate.name === appName) ??
    initializeApp({ credential: applicationDefault(), projectId }, appName);
  const db = getFirestore(app, databaseId);
  const identityDb = getFirestore(app, identityDatabaseId);
  const bucket = getStorage(app).bucket(bucketName);
  const { studyId, studyVersion, cutoff } = request;

  const content = await readContent(db, studyId, studyVersion);
  if (content.config.isSynthetic !== request.synthetic) {
    throw new Error('A synthetic export takes a synthetic study, and a synthetic study only a synthetic export.');
  }
  const windowDays = values['ignore-window'] ? 0 : content.config.withdrawalWindowDays;
  const exportId = newId('sex');
  const wanted = new Set<ExportFile>([...request.files, 'manifest.json']);

  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const found = await db.collection('studySessions').where('studyId', '==', studyId).get();
    // Every session is seen as it was at this instant, each in a short transaction of its own: Firestore
    // ends one that would read them all after about a minute.
    const snapshot = <T>(of: Firestore, read: (tx: Transaction) => Promise<T>) =>
      of.runTransaction(read, { readOnly: true, readTime: found.readTime });
    const readTime = found.readTime.toDate();
    const maxWithdrawalSeq = (await snapshot(db, (tx) => studyCounters.get(db, [studyId], tx)))?.withdrawalSeq ?? 0;
    const candidates = found.docs
      .map((doc) => StoredSession.parse(fromStored(doc.data())))
      .filter((s) => s.studyVersion === studyVersion && !(s.endedAt && Date.parse(s.endedAt) >= Date.parse(cutoff)));

    const examine = async (session: StoredSession) => {
      const { use, data } = await snapshot(db, async (tx) => {
        const tombstone = (await tombstones.get(db, [session.sessionId], tx)) !== null;
        // A synthetic export applies every other rule to its synthetic sessions, and takes no real one.
        const isSynthetic = request.synthetic ? !session.isSynthetic : session.isSynthetic;
        const use = deriveDataUse({ ...session, isSynthetic }, tombstone, readTime, windowDays);
        return { use, data: use === 'RESEARCH_ELIGIBLE' ? await readSession(db, tx, session) : null };
      });
      if (use === 'EXCLUDED_WITHDRAWN' || use === 'NOT_ENDED') return { use, data, consentAgrees: null };
      const [formA, formB] = await snapshot(identityDb, (tx) =>
        Promise.all((['A', 'B'] as const).map((form) => consentRecords.get(identityDb, [session.sessionId, form], tx))),
      );
      const consentAgrees =
        formA?.decision === 'ACCEPTED' && formA.version === session.formA.version && (formB?.decision ?? 'PENDING') === session.formB.decision;
      return { use, data, consentAgrees };
    };

    const excluded = { notEnded: 0, formBNotAccepted: 0, withdrawn: 0, synthetic: 0, windowOpen: 0 };
    const included: SessionData[] = [];
    // Sessions left out are checked too: a half-saved Form B is what would leave a willing participant out.
    const mismatched: Array<{ id: string; included: boolean }> = [];
    let consentRecordsChecked = 0;
    for (let start = 0; start < candidates.length; start += SESSIONS_AT_ONCE) {
      const group = candidates.slice(start, start + SESSIONS_AT_ONCE);
      for (const [i, { use, data, consentAgrees }] of (await Promise.all(group.map(examine))).entries()) {
        if (data) included.push(data);
        else if (use !== 'RESEARCH_ELIGIBLE') excluded[EXCLUSIONS[use]]++;
        if (consentAgrees !== null) consentRecordsChecked++;
        if (consentAgrees === false) mismatched.push({ id: analysisId(key, 'session', group[i]!.sessionId), included: data !== null });
      }
    }

    const tables = Object.fromEntries(Object.keys(TABLES).map((table) => [table, [] as Row[]])) as Record<Table, Row[]>;
    const built = included.map((data) =>
      sessionRows(data, { key, recipientClass: request.recipientClass, thresholds, questions: content.questions }),
    );
    for (const { rows } of built) for (const table of Object.keys(TABLES) as Table[]) tables[table].push(...rows[table]);

    const flagCounts: Record<string, number> = {};
    for (const flag of built.flatMap((b) => b.flags)) flagCounts[flag] = (flagCounts[flag] ?? 0) + 1;

    const json = (value: unknown, count = 1) => ({ body: `${JSON.stringify(value, null, 2)}\n`, count });
    const columns = dictionary(content.config.versions.metrics);
    const contents = new Map<ExportFile, { body: string; count: number }>([
      ...(Object.keys(TABLES) as Table[]).map(
        (table) => [table, { body: writeTable(table, tables[table]), count: tables[table].length }] as const,
      ),
      ['content.json', json(content)],
      ['data_dictionary.json', json(columns, columns.length)],
      [
        'quality_report.json',
        json({
          flags: flagCounts,
          reconciliation: {
            commitsReplayed: built.reduce((sum, b) => sum + b.replayed, 0),
            commitsMismatched: built.reduce((sum, b) => sum + b.mismatched, 0),
            consentRecordsChecked,
            // The file goes to recipients: who was left out is named only in the custodian's log.
            consentMismatches: mismatched.filter((m) => m.included).map((m) => m.id),
            consentMismatchesExcluded: mismatched.filter((m) => !m.included).length,
            scoreMismatches: built.flatMap((b) => b.scoreMismatches),
          },
          excluded,
        }),
      ],
    ]);
    const files = [...contents].filter(([file]) => wanted.has(file));

    const manifest: ExportManifest = {
      exportId,
      request,
      readTime: readTime.toISOString(),
      maxWithdrawalSeq,
      schemaVersion: STUDY_CONTRACTS_VERSION,
      metricVersion: content.config.versions.metrics,
      contentVersions: {
        study: studyVersion,
        questionBank: content.config.versions.questionBank,
        challengeBank: content.config.versions.challengeBank,
      },
      counts: Object.fromEntries(files.map(([file, { count }]) => [file, count])),
      sha256: Object.fromEntries(files.map(([file, { body }]) => [file, createHash('sha256').update(body).digest('hex')])),
      excluded,
      generatedAt: new Date().toISOString(),
      publishedAt: null,
    };
    log(`Sessions included: ${included.length}. Excluded: ${JSON.stringify(excluded)}`);
    if (mismatched.length > 0) log(`Sessions whose consent records disagree with them: ${mismatched.map((m) => m.id).join(', ')}`);
    if (!values.confirm) {
      log('Dry run: nothing written. Add --confirm --operator <name> to write.');
      return { exportId: null, manifest: null };
    }

    await saveJob(db, { ...manifest, status: 'RUNNING' });
    // Listed before the fence, so a withdrawal that the fence does not see can find this export.
    for (let start = 0; start < built.length; start += WRITES) {
      await runStudyTx(db, async (tx) => {
        for (const { analysisSessionId } of built.slice(start, start + WRITES)) {
          includedSessions.create(tx, db, [exportId, analysisSessionId], { analysisSessionId });
        }
      });
    }
    const published = { ...manifest, publishedAt: new Date().toISOString() };
    const prefix = `exports/${studyId}/${exportId}`;
    const withdrawn = async () => {
      if (!(await changed(db, studyId, maxWithdrawalSeq, included))) return false;
      log('A withdrawal happened during the export: starting again.');
      await bucket.deleteFiles({ prefix: `${prefix}/` });
      await db.recursiveDelete(exportJobs.ref(db, exportId).collection('included'));
      return true;
    };
    await hooks.beforeFence?.(attempt, exportId);
    if (await withdrawn()) continue;

    for (const [file, { body }] of [...files, ['manifest.json', json(published)] as const]) {
      await bucket.file(`${prefix}/${file}`).save(body, { resumable: false });
    }
    await hooks.afterUpload?.(attempt, exportId);
    if (await withdrawn()) continue;
    await saveJob(db, { ...published, status: 'PUBLISHED' });
    await runStudyTx(identityDb, async (tx) =>
      studyAudit.create(tx, identityDb, [randomUUID()], {
        actor: operator,
        command: `study:export ${exportId} ${request.recipientClass}${values['ignore-window'] ? ' ignore-window' : ''}`,
        studyId,
        counts: { sessions: included.length, ...excluded },
        at: published.publishedAt,
      }),
    );
    log(`Published gs://${bucketName}/${prefix}/`);
    return { exportId, manifest: published };
  }

  await runStudyTx(db, async (tx) => exportJobs.update(tx, db, [exportId], { status: 'FAILED' }));
  throw new Error(`Withdrawals kept arriving: the export gave up after ${ATTEMPTS} attempts.`);
}

const saveJob = (db: Firestore, job: StoredExportJob) => runStudyTx(db, async (tx) => exportJobs.set(tx, db, [job.exportId], job));

/** The fence: nothing read may have been withdrawn since. */
async function changed(db: Firestore, studyId: string, seq: number, included: SessionData[]): Promise<boolean> {
  if (((await studyCounters.get(db, [studyId]))?.withdrawalSeq ?? 0) !== seq) return true;
  for (const { session } of included) {
    const now = await sessions.ref(db, session.sessionId).get();
    if (!now.exists || now.get('dataUseGate') !== session.dataUseGate) return true;
  }
  return false;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  exportStudy(process.argv.slice(2), process.env, console.log).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
