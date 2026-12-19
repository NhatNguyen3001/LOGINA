import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import type { DebriefLookupResult } from '@logina/contracts/study/internal';
import { allocations, assignments, deliveries, participantCodes, sessions, tombstones } from '@logina/db/study';
import { audit, connect, fail, lookupKey, need, type Env } from './custodian.js';
import { readContent } from './export/read.js';

/**
 * Custodian CLI: `pnpm study:debrief-lookup --code XXXXX-XXXXX-X --operator <name>`. For a participant who lost
 * their browser (D-16): prints the challenges they were shown and the corrections. Writes only the audit line.
 */
export async function debriefLookup(argv: string[], env: Env, log: (line: string) => void): Promise<DebriefLookupResult> {
  const { values } = parseArgs({ args: argv, options: { code: { type: 'string' }, operator: { type: 'string' } } });
  const codeHmac = lookupKey(env, values.code);
  const operator = need('--operator', values.operator);
  const { db, identityDb } = connect(env);

  const record = await participantCodes.get(identityDb, [codeHmac]);
  if (!record) throw new Error('No session matches this code.');
  const { sessionId, studyId } = record;
  const session = (await tombstones.get(db, [sessionId])) ? null : await sessions.get(db, [sessionId]);
  const result: DebriefLookupResult = { found: session !== null, items: [] };

  if (session) {
    const { challenges } = await readContent(db, studyId, session.studyVersion);
    const plans = (await allocations.get(db, [sessionId]))?.attempts ?? [];
    for (const { attemptId, index } of [...plans].sort((a, b) => a.index - b.index)) {
      // Only what reached the participant.
      if (!(await deliveries.get(db, [sessionId, attemptId]))) continue;
      const assignment = await assignments.get(db, [sessionId, attemptId]);
      const challenge = challenges.find((c) => c.challengeId === assignment?.challengeId);
      if (!challenge) throw new Error(`Question ${index} has a delivery but no challenge text.`);
      result.items.push({ questionIndex: index, deliveredChallenge: challenge.text, correction: challenge.correction });
    }
  }

  await audit(identityDb, {
    actor: operator,
    command: 'study:debrief-lookup',
    studyId,
    counts: { items: result.items.length },
    at: new Date().toISOString(),
  });
  if (!result.found) log('The data of this session has been deleted: there is nothing to send.');
  for (const item of result.items) {
    log(`Question ${item.questionIndex}\n  Challenge: ${item.deliveredChallenge}\n  Correction: ${item.correction}`);
  }
  if (result.found && result.items.length === 0) log('No challenge was shown to this participant.');
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  debriefLookup(process.argv.slice(2), process.env, console.log).catch(fail);
}
