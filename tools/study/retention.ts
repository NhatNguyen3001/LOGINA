import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { deleteSession, fromStored, StoredSession, versions, type DeletionDeps } from '@logina/db/study';
import { deriveDataUse } from '@logina/domain/study';
import { audit, authUserDeleter, connect, fail, need, type Env } from './custodian.js';

/**
 * Custodian CLI: `pnpm study:retention --before <date> [--confirm --operator <name>]`, for STUDY_ID.
 * Lists sessions that ended before the date (retention over) and sessions without an accepted Form B
 * whose withdrawal window has passed (D-17). Deletes them only with --confirm.
 */

export interface RetentionDeps {
  deleteAuthUser: DeletionDeps['deleteAuthUser'];
  now: () => Date;
}

export interface Listed {
  sessionId: string;
  reason: 'RETENTION_ENDED' | 'NO_FORM_B';
  endedAt: string;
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

  const listed: Listed[] = [];
  for (const doc of (await db.collection('studySessions').where('studyId', '==', studyId).get()).docs) {
    const session = StoredSession.parse(fromStored(doc.data()));
    // A blocked session belongs to its withdrawal.
    if (session.dataUseGate === 'BLOCKED' || session.status !== 'ENDED' || !session.endedAt) continue;
    const { sessionId, endedAt } = session;
    if (Date.parse(endedAt) < before.getTime()) {
      listed.push({ sessionId, endedAt, reason: 'RETENTION_ENDED' });
      continue;
    }
    // Synthetic sessions follow the same rule here.
    const use = deriveDataUse({ ...session, isSynthetic: false }, false, now, await windowOf(session.studyVersion));
    if (use === 'EXCLUDED_NO_FORM_B') listed.push({ sessionId, endedAt, reason: 'NO_FORM_B' });
  }

  for (const { reason, endedAt } of listed) log(`${reason}: a session that ended ${endedAt}`);
  log(`Sessions listed: ${listed.length}`);
  if (!values.confirm) {
    log('Dry run: nothing deleted. Add --confirm --operator <name> to delete.');
    return { listed, deleted: 0, failed: 0 };
  }

  let deleted = 0;
  let failed = 0;
  for (const { sessionId } of listed) {
    const results = await deleteSession({ db, identityDb, deleteAuthUser: deps.deleteAuthUser }, sessionId);
    if (Object.values(results).some((r) => r === 'FAILED' || r === 'PENDING')) failed++;
    else deleted++;
  }
  await audit(identityDb, {
    actor: operator,
    command: `study:retention before=${before.toISOString()}`,
    studyId,
    counts: { listed: listed.length, deleted, failed },
    at: new Date().toISOString(),
  });
  log(`Deleted: ${deleted}. Failed: ${failed}${failed ? ' (run again to finish)' : ''}.`);
  return { listed, deleted, failed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  retention(process.argv.slice(2), process.env, console.log)
    .then(({ failed }) => {
      if (failed) process.exitCode = 1;
    })
    .catch(fail);
}
