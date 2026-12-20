import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { newId } from '@logina/db';
import {
  applyChange,
  consentRecords,
  deleteSession,
  fromStored,
  paths,
  runStudyTx,
  sessions,
  StoredSession,
  StoredSessionIdentity,
  StoredVersion,
  tombstones,
  versions,
  type DeletionDeps,
} from '@logina/db/study';
import { deriveDataUse } from '@logina/domain/study';
import type { Firestore } from 'firebase-admin/firestore';
import { audit, authUserDeleter, connect, fail, need, type Env } from './custodian.js';

/**
 * Custodian CLI: `pnpm study:retention [--before <date>] [--confirm --operator <name>]`, for STUDY_ID.
 * Lists sessions without an accepted Form B whose withdrawal window has passed (D-17) and what never got
 * going and is older than that window: sessions never started, and identities left without a session.
 * With --before it also lists every session that ended before that date, consented ones included.
 * Deletes them only with --confirm.
 */

/**
 * A floor, not the whole rule: D-09 counts from the project's completion, which this tool does not know, so
 * the date is the custodian's to choose. Synthetic sessions may go at any time.
 */
const RETENTION_YEARS = 5;

export interface RetentionDeps {
  deleteAuthUser: DeletionDeps['deleteAuthUser'];
  now: () => Date;
  /** Test seam: runs between the listing and the deletes. */
  beforeDelete?: () => Promise<void>;
}

export interface Listed {
  sessionId: string;
  reason: 'RETENTION_ENDED' | 'NO_FORM_B' | 'NEVER_STARTED' | 'NO_SESSION';
  /** When the session ended; when it or its identity was created, for one that never started. */
  endedAt: string;
}

/**
 * Closes a session to its participant, who could otherwise still write to it while it is being deleted.
 * False when it is no longer due. The gate without a `withdrawnAt` is what an interrupted delete leaves,
 * and the next run still lists it.
 */
function close(db: Firestore, sessionId: string, isDue: (session: StoredSession) => boolean, now: Date): Promise<boolean> {
  const eventId = newId('ssv');
  return runStudyTx(db, async (tx) => {
    const session = await sessions.get(db, [sessionId], tx);
    if (!session || !isDue(session)) return false;
    if (session.dataUseGate === 'OPEN') {
      applyChange(tx, db, session, { patch: { dataUseGate: 'BLOCKED' }, events: [{ eventId, eventType: 'SESSION_BLOCKED' }], writes: [] }, now);
    }
    return true;
  });
}

/** Gives a session back to its participant. A withdrawal that came in between keeps it closed. */
const reopen = (db: Firestore, sessionId: string) =>
  runStudyTx(db, async (tx) => {
    const session = await sessions.get(db, [sessionId], tx);
    if (session && session.withdrawnAt === null) sessions.update(tx, db, [sessionId], { dataUseGate: 'OPEN' });
  });

export async function retention(
  argv: string[],
  env: Env,
  log: (line: string) => void,
  deps: RetentionDeps = { deleteAuthUser: authUserDeleter(env), now: () => new Date() },
): Promise<{ listed: Listed[]; deleted: number; failed: number }> {
  const { values } = parseArgs({
    args: argv,
    options: { before: { type: 'string' }, operator: { type: 'string' }, confirm: { type: 'boolean', default: false } },
  });
  const before = values.before === undefined ? null : new Date(values.before);
  if (before && Number.isNaN(before.getTime())) throw new Error('--before is not a date.');
  const studyId = need('STUDY_ID', env.STUDY_ID);
  const operator = values.confirm ? need('--operator', values.operator) : '';
  const { db, identityDb } = connect(env);
  const now = deps.now();
  // A date ahead of today would end the retention of sessions that have only just finished.
  if (before && before > now && values.confirm) throw new Error('--before is in the future: run without --confirm to look, never to delete.');

  const windows = new Map<string, number>();
  const windowOf = async (version: string) => {
    if (!windows.has(version)) {
      const stored = await versions.get(db, [studyId, version]);
      if (!stored) throw new Error(`Study ${studyId} has no version ${version}.`);
      windows.set(version, stored.config.withdrawalWindowDays);
    }
    return windows.get(version)!;
  };

  const olderThan = (createdAt: string, days: number) => now.getTime() - Date.parse(createdAt) > days * 86_400_000;

  const reasonFor = (session: StoredSession, windowDays: number): Listed['reason'] | null => {
    // A withdrawn session belongs to its withdrawal.
    if (session.withdrawnAt !== null) return null;
    if (session.status === 'CREATED') return olderThan(session.createdAt, windowDays) ? 'NEVER_STARTED' : null;
    if (session.status !== 'ENDED' || !session.endedAt) return null;
    if (before && Date.parse(session.endedAt) < before.getTime()) return 'RETENTION_ENDED';
    // Synthetic sessions follow the same rule here, and so does one an interrupted run has closed.
    const use = deriveDataUse({ ...session, isSynthetic: false, dataUseGate: 'OPEN' }, false, now, windowDays);
    if (use === 'EXCLUDED_NO_FORM_B') return 'NO_FORM_B';
    // Closed by a run that was interrupted: it may be half deleted, so it stays due whatever the date asked for now.
    return session.dataUseGate === 'BLOCKED' ? 'RETENTION_ENDED' : null;
  };
  /** The participant accepted, but the session never heard of it: to be repaired, not deleted. */
  const acceptedFormB = async (sessionId: string) => (await consentRecords.get(identityDb, [sessionId, 'B']))?.decision === 'ACCEPTED';

  const keepUntil = new Date(now);
  keepUntil.setUTCFullYear(keepUntil.getUTCFullYear() - RETENTION_YEARS);
  let tooSoon = 0;

  const listed: Listed[] = [];
  const found = new Set<string>();
  for (const doc of (await db.collection('studySessions').where('studyId', '==', studyId).get()).docs) {
    const session = StoredSession.parse(fromStored(doc.data()));
    found.add(session.sessionId);
    const reason = reasonFor(session, await windowOf(session.studyVersion));
    if (!reason) continue;
    const { sessionId } = session;
    const endedAt = session.endedAt ?? session.createdAt;
    if (reason === 'NO_FORM_B' && (await acceptedFormB(sessionId))) {
      log(`CONSENT_MISMATCH: a session dated ${endedAt} has an accepted Form B on record but not in the session. Kept.`);
      continue;
    }
    if (reason === 'RETENTION_ENDED' && !session.isSynthetic && Date.parse(endedAt) >= keepUntil.getTime()) tooSoon++;
    listed.push({ sessionId, endedAt, reason });
  }

  // Without a session there is no version to ask, so the longest window of the study's versions applies.
  const all = (await db.collection(`${paths.study(studyId)}/versions`).get()).docs;
  const longest = all.length ? Math.max(...all.map((d) => StoredVersion.parse(fromStored(d.data())).config.withdrawalWindowDays)) : Infinity;
  for (const doc of (await identityDb.collection('sessionIdentities').where('studyId', '==', studyId).get()).docs) {
    const { sessionId, createdAt } = StoredSessionIdentity.parse(fromStored(doc.data()));
    if (found.has(sessionId) || !olderThan(createdAt, longest) || (await tombstones.get(db, [sessionId]))) continue;
    listed.push({ sessionId, endedAt: createdAt, reason: 'NO_SESSION' });
  }

  for (const { reason, endedAt } of listed) log(`${reason}: a session dated ${endedAt}`);
  log(`Sessions listed: ${listed.length}`);
  if (tooSoon > 0) {
    const problem = `--before reaches ${tooSoon} real sessions that ended less than ${RETENTION_YEARS} years ago`;
    if (values.confirm) throw new Error(`${problem}. Leave --before out to delete only what has no accepted Form B.`);
    log(`${problem}: --confirm would refuse.`);
  }
  if (!values.confirm) {
    log('Dry run: nothing deleted. Add --confirm --operator <name> to delete.');
    return { listed, deleted: 0, failed: 0 };
  }

  let deleted = 0;
  let failed = 0;
  let skipped = 0;
  await deps.beforeDelete?.();
  for (const { sessionId, reason } of listed) {
    // What was listed may have moved since: the participant pressed Start or accepted Form B, or the session was written late.
    try {
      const due =
        reason === 'NO_SESSION'
          ? !(await sessions.ref(db, sessionId).get()).exists
          : await close(db, sessionId, (session) => reasonFor(session, windows.get(session.studyVersion)!) === reason, now);
      if (!due) {
        skipped++;
        continue;
      }
      // The record is written before the session, so one may have arrived just before the session was closed.
      if (reason === 'NO_FORM_B' && (await acceptedFormB(sessionId))) {
        await reopen(db, sessionId);
        skipped++;
        continue;
      }
      const results = await deleteSession({ db, identityDb, deleteAuthUser: deps.deleteAuthUser }, sessionId);
      if (Object.values(results).some((r) => r === 'FAILED' || r === 'PENDING')) failed++;
      else deleted++;
    } catch {
      // The others still go, and the audit line below is always written.
      failed++;
    }
  }
  await audit(identityDb, {
    actor: operator,
    command: `study:retention before=${before?.toISOString() ?? 'none'}`,
    studyId,
    counts: { listed: listed.length, deleted, failed, skipped },
    at: new Date().toISOString(),
  });
  log(`Deleted: ${deleted}. Skipped as no longer due: ${skipped}. Failed: ${failed}${failed ? ' (run again to finish)' : ''}.`);
  return { listed, deleted, failed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  retention(process.argv.slice(2), process.env, console.log)
    .then(({ failed }) => {
      if (failed) process.exitCode = 1;
    })
    .catch(fail);
}
