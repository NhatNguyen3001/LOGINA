import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runStudyTx, studyControls } from '@logina/db/study';
import { audit, connect, fail, need, type Env } from './custodian.js';

/**
 * Custodian CLI: `pnpm study:collection --open|--close --reason <text> --operator <name> --confirm`, for
 * STUDY_ID. Without --confirm it only says what the switch is now. This is one of the two keys: new
 * sessions also need STUDY_COLLECTION_ENABLED=true on the API. Closing stops new sessions and Start; a
 * session that has started still runs to its debrief, Form B and completion.
 */
export async function setCollection(argv: string[], env: Env, log: (line: string) => void): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      open: { type: 'boolean', default: false },
      close: { type: 'boolean', default: false },
      confirm: { type: 'boolean', default: false },
      reason: { type: 'string' },
      operator: { type: 'string' },
    },
  });
  if (values.open === values.close) throw new Error('Pass exactly one of --open and --close.');
  const studyId = need('STUDY_ID', env.STUDY_ID);
  const { db, identityDb } = connect(env);

  const before = await studyControls.get(db, [studyId]);
  log(`Study ${studyId}: the custodian's switch is ${before ? `${before.collectionOpen ? 'open' : 'closed'} since ${before.changedAt}` : 'not set, which counts as closed'}.`);
  const wanted = values.open ? 'open' : 'closed';
  if (!values.confirm) {
    log(`Dry run: nothing changed. Add --confirm --reason <text> --operator <name> to make it ${wanted}.`);
    return;
  }
  const reason = need('--reason', values.reason);
  const operator = need('--operator', values.operator);
  const at = new Date().toISOString();
  await runStudyTx(db, async (tx) => studyControls.set(tx, db, [studyId], { collectionOpen: values.open, changedAt: at, changedBy: operator, reason }));
  log(`The custodian's switch is now ${wanted}.`);
  if (values.open) log('New sessions also need STUDY_COLLECTION_ENABLED=true on study-api and an approved version.');
  await audit(identityDb, { actor: operator, command: `study:collection --${values.open ? 'open' : 'close'}`, studyId, counts: {}, at });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  setCollection(process.argv.slice(2), process.env, console.log).catch(fail);
}
