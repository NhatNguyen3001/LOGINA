import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { newId } from '@logina/db';
import {
  applyChange,
  deleteSession,
  fromStored,
  includedSessions,
  participantCodes,
  runStudyTx,
  sessions,
  StoredWithdrawalRequest,
  studyCounters,
  tombstones,
  withdrawalRequests,
  type DeletionDeps,
} from '@logina/db/study';
import type { Firestore } from 'firebase-admin/firestore';
import { analysisId } from './analysis-id.js';
import { audit, authUserDeleter, connect, fail, lookupKey, need, secret, type Env } from './custodian.js';

/**
 * Custodian CLI: `pnpm study:withdraw --code XXXXX-XXXXX-X --channel email|in_person|other --operator <name>
 * --confirm [--requested-at <ISO>] [--note <text>]`. Without --confirm it only says what it found.
 * The code is typed by the custodian from the participant's message and is never stored or printed.
 */

export interface WithdrawDeps {
  deleteAuthUser: DeletionDeps['deleteAuthUser'];
  /** Test seam: runs once access is blocked and before anything is deleted. */
  afterBlock?: () => Promise<void>;
}

/** T16: blocks access, records the withdrawal for exports and leaves the tombstone, all at once. */
async function block(db: Firestore, sessionId: string, studyId: string, now: Date): Promise<number> {
  return runStudyTx(db, async (tx) => {
    const session = await sessions.get(db, [sessionId], tx);
    const tombstone = await tombstones.get(db, [sessionId], tx);
    const counter = await studyCounters.get(db, [studyId], tx);
    if (tombstone) return tombstone.withdrawalSeq;
    const withdrawalSeq = (counter?.withdrawalSeq ?? 0) + 1;
    const withdrawnAt = now.toISOString();
    if (session) {
      const change = { patch: { dataUseGate: 'BLOCKED' as const, withdrawnAt }, events: [{ eventId: newId('ssv'), eventType: 'SESSION_BLOCKED' as const }], writes: [] };
      applyChange(tx, db, session, change, now);
    }
    studyCounters.set(tx, db, [studyId], { withdrawalSeq });
    tombstones.create(tx, db, [sessionId], { sessionId, studyId, withdrawalSeq, withdrawnAt });
    return withdrawalSeq;
  });
}

/** Exports are listed by analysis ID, so nothing has to be kept that leads back to the session. */
async function exportsWith(db: Firestore, studyId: string, analysisSessionId: string): Promise<string[]> {
  const jobs = await db.collection('exportJobs').where('request.studyId', '==', studyId).get();
  const listed = await Promise.all(
    jobs.docs.map(async (job) => ((await includedSessions.get(db, [job.id, analysisSessionId])) ? job.id : null)),
  );
  return listed.filter((id) => id !== null).sort();
}

export async function withdraw(
  argv: string[],
  env: Env,
  log: (line: string) => void,
  deps: WithdrawDeps = { deleteAuthUser: authUserDeleter(env) },
): Promise<StoredWithdrawalRequest | null> {
  const { values } = parseArgs({
    args: argv,
    options: {
      code: { type: 'string' },
      channel: { type: 'string' },
      'requested-at': { type: 'string' },
      note: { type: 'string' },
      operator: { type: 'string' },
      confirm: { type: 'boolean', default: false },
    },
  });
  const codeHmac = lookupKey(env, values.code);
  const channel = StoredWithdrawalRequest.shape.channel.parse(need('--channel', values.channel).toUpperCase());
  const exportKey = secret(env, 'STUDY_EXPORT_HMAC_SECRET');
  const operator = values.confirm ? need('--operator', values.operator) : '';
  const { db, identityDb } = connect(env);

  const record = await participantCodes.get(identityDb, [codeHmac]);
  if (!record) throw new Error('No session matches this code.');
  const { sessionId, studyId } = record;
  const found = await identityDb.collection('withdrawalRequests').where('codeHmac', '==', codeHmac).limit(1).get();
  const existing = found.empty ? null : StoredWithdrawalRequest.parse(fromStored(found.docs[0]!.data()));
  if (existing?.status === 'COMPLETED') {
    log(`Already completed: request ${existing.requestId}.`);
    return existing;
  }
  const affectedExports = await exportsWith(db, studyId, analysisId(exportKey, 'session', sessionId));
  if (!values.confirm) {
    const session = await sessions.get(db, [sessionId]);
    log(`Study ${studyId}: ${session ? `a session, ${session.status}` : 'the session data is already gone'}. Exports that included it: ${affectedExports.length}.`);
    log('Dry run: nothing written or deleted. Add --confirm --operator <name> to withdraw.');
    return null;
  }

  const now = new Date();
  const request: StoredWithdrawalRequest = existing ?? {
    requestId: newId('swr'),
    status: 'VERIFIED',
    withdrawalSeq: null,
    perTarget: {},
    affectedExports: [],
    completedAt: null,
    codeHmac,
    channel,
    requestedAt: values['requested-at'] ?? now.toISOString(),
    note: values.note ?? null,
  };
  const save = () => runStudyTx(identityDb, async (tx) => withdrawalRequests.set(tx, identityDb, [request.requestId], request));
  await save();

  request.withdrawalSeq = await block(db, sessionId, studyId, now);
  request.status = 'PROCESSING';
  if (record.withdrawnAt === null) {
    await runStudyTx(identityDb, async (tx) => participantCodes.markWithdrawn(tx, identityDb, [codeHmac], now.toISOString()));
  }
  await save();
  await deps.afterBlock?.();

  request.perTarget = await deleteSession({ db, identityDb, deleteAuthUser: deps.deleteAuthUser }, sessionId);
  const complete = !Object.values(request.perTarget).some((result) => result === 'FAILED' || result === 'PENDING');
  // Read again: an export may have been listed since the first look.
  request.affectedExports = await exportsWith(db, studyId, analysisId(exportKey, 'session', sessionId));
  request.status = complete ? 'COMPLETED' : 'PARTIAL';
  request.completedAt = complete ? new Date().toISOString() : null;
  await save();
  await audit(identityDb, {
    actor: operator,
    command: `study:withdraw ${request.requestId} ${request.status}`,
    studyId,
    counts: { sessions: 1, affectedExports: request.affectedExports.length },
    at: new Date().toISOString(),
  });

  log(`Request ${request.requestId}: ${request.status}. ${JSON.stringify(request.perTarget)}`);
  log(`Affected exports to recall: ${request.affectedExports.join(', ') || 'none'}`);
  if (!complete) log('Run the same command again to finish.');
  return request;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  withdraw(process.argv.slice(2), process.env, console.log)
    .then((result) => {
      if (result?.status === 'PARTIAL') process.exitCode = 1;
    })
    .catch(fail);
}
