import type { EventAck, EventBatchReq } from '@logina/contracts/study';
import { sessions } from '@logina/db/study';
import { planEvents, readNamed } from '../events/store.js';
import { consumeRate } from '../middleware/rate-limit.js';
import { applyChange, inSessionTx } from '../run-transition.js';
import { ownIdentity, type SessionDeps } from './session.js';

/** The batch envelope; each event is checked on its own. */
export type EventBatch = Omit<EventBatchReq, 'events'> & { events: unknown[] };

/** Stores what it can. No state version change and no idempotency record: event IDs make it safe to repeat. */
export async function sendEvents(deps: SessionDeps, uid: string, batch: EventBatch): Promise<EventAck> {
  const { db, env } = deps;
  const { sessionId } = await ownIdentity(deps, uid);
  const now = deps.now();
  await consumeRate(db, 'STUDY_EVENTS', { perUid: env.STUDY_RATE_EVENTS }, { studyId: env.STUDY_ID, uid, now });

  return inSessionTx<EventAck>(db, sessionId, now, async (tx, session, expiry) => {
    if (session.dataUseGate === 'BLOCKED') return { refused: { code: 'SESSION_BLOCKED' } };
    const named = await readNamed(tx, db, sessionId, batch.events);
    const current = expiry ? applyChange(tx, db, session, expiry, now) : session;
    const { ack, sessionEvents, writes } = planEvents({
      env,
      db,
      before: session,
      session: current,
      raw: batch.events,
      named,
      reported: batch,
      now,
      via: 'BATCH',
    });
    for (const write of writes) write(tx);
    sessions.update(tx, db, [sessionId], { events: sessionEvents });
    return { value: ack };
  });
}
