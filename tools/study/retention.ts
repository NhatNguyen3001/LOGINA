import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { newId } from '@logina/db';
import {
  applyChange,
  deleteSession,
  fromStored,
  paths,
  readEnd,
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
 * Custodian CLI: `pnpm study:retention --before <date> [--confirm --operator <name>]`, for STUDY_ID.
 * Lists sessions that ended before the date (retention over) and sessions without an accepted Form B
 * whose withdrawal window has passed (D-17), then what never got going and is older than that window:
 * sessions never started, and identities left without a session. Deletes them only with --confirm.
 */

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
 * Ends a session that was never started, so that a Start arriving now is refused. False when it is no
 * longer CREATED. An interrupted delete leaves it ENDED, which the next run still lists.
 */
function closeUnstarted(db: Firestore, sessionId: string, now: Date): Promise<boolean> {
  const eventId = newId('ssv');
  return runStudyTx(db, async (tx) => {
    const session = await sessions.get(db, [sessionId], tx);
    if (!session || session.status !== 'CREATED' || session.dataUseGate === 'BLOCKED') return false;
    const end = await readEnd(tx, db, session, 'EXPIRED', new Date(session.createdAt), eventId);
    applyChange(tx, db, session, end, now);
    return true;
  });
}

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
  const before = new Date(need('--before', values.before));
  if (Number.isNaN(before.getTime())) throw new Error('--before is not a date.');
  const studyId = need('STUDY_ID', env.STUDY_ID);
  const operator = values.confirm ? need('--operator', values.operator) : '';
  const { db, identityDb } = connect(env);
  const now = deps.now();
  // A date ahead of today would end the retention of sessions that have only just finished.
  if (before > now && values.confirm) throw new Error('--before is in the future: run without --confirm to look, never to delete.');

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

  const listed: Listed[] = [];
  const found = new Set<string>();
  for (const doc of (await db.collection('studySessions').where('studyId', '==', studyId).get()).docs) {
    const session = StoredSession.parse(fromStored(doc.data()));
    found.add(session.sessionId);
    // A blocked session belongs to its withdrawal.
    if (session.dataUseGate === 'BLOCKED') continue;
    if (session.status === 'CREATED') {
      const { sessionId, createdAt } = session;
      if (olderThan(createdAt, await windowOf(session.studyVersion))) listed.push({ sessionId, endedAt: createdAt, reason: 'NEVER_STARTED' });
      continue;
    }
    if (session.status !== 'ENDED' || !session.endedAt) continue;
    const { sessionId, endedAt } = session;
    if (Date.parse(endedAt) < before.getTime()) {
      listed.push({ sessionId, endedAt, reason: 'RETENTION_ENDED' });
      continue;
    }
    // Synthetic sessions follow the same rule here.
    const use = deriveDataUse({ ...session, isSynthetic: false }, false, now, await windowOf(session.studyVersion));
    if (use === 'EXCLUDED_NO_FORM_B') listed.push({ sessionId, endedAt, reason: 'NO_FORM_B' });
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
  if (!values.confirm) {
    log('Dry run: nothing deleted. Add --confirm --operator <name> to delete.');
    return { listed, deleted: 0, failed: 0 };
  }

  let deleted = 0;
  let failed = 0;
  let skipped = 0;
  await deps.beforeDelete?.();
  for (const { sessionId, reason } of listed) {
    // What was listed may have moved since: the participant pressed Start, or the session was written late.
    const due =
      reason === 'NEVER_STARTED'
        ? await closeUnstarted(db, sessionId, now)
        : reason !== 'NO_SESSION' || !(await sessions.ref(db, sessionId).get()).exists;
    if (!due) {
      skipped++;
      continue;
    }
    const results = await deleteSession({ db, identityDb, deleteAuthUser: deps.deleteAuthUser }, sessionId);
    if (Object.values(results).some((r) => r === 'FAILED' || r === 'PENDING')) failed++;
    else deleted++;
  }
  await audit(identityDb, {
    actor: operator,
    command: `study:retention before=${before.toISOString()}`,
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
