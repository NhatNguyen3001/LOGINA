import { readEnd } from '@logina/db/study';
import { StudyError } from '../errors.js';
import type { Change } from '../run-transition.js';
import type { SessionDeps } from './session.js';
import { eventTransition, type CommitInput, type EventRequest, type SessionContext } from './task-commit.js';

const nothing = async () => null;

/** An event that happens to the session, tagged with the attempt it interrupted. */
const sessionEvent = (ctx: SessionContext, eventType: 'SESSION_PAUSED' | 'SESSION_RESUMED', body: EventRequest): Change['events'] => [
  { eventId: ctx.ids.event, eventType, attemptId: ctx.session.currentAttemptId, clientActionTime: body.actionTime },
];

/** T10: stage, phase and expiry stay as they are. */
export const pause = (deps: SessionDeps, input: CommitInput<EventRequest>) =>
  eventTransition(deps, 'pause', input, {
    load: nothing,
    change: (ctx) => ({
      patch: { status: 'PAUSED', pausedAt: ctx.now.toISOString(), pauseCount: ctx.session.pauseCount + 1 },
      events: sessionEvent(ctx, 'SESSION_PAUSED', input.body),
      writes: [],
    }),
  });

/** T11: expiry is not extended. */
export const resume = (deps: SessionDeps, input: CommitInput<EventRequest>) =>
  eventTransition(deps, 'resume', input, {
    load: nothing,
    change: (ctx) => ({
      patch: {
        status: 'ACTIVE',
        pausedAt: null,
        pausedMsServer: ctx.session.pausedMsServer + Math.max(0, ctx.now.getTime() - Date.parse(ctx.session.pausedAt!)),
      },
      events: sessionEvent(ctx, 'SESSION_RESUMED', input.body),
      writes: [],
    }),
  });

/** T3 from CREATED, T13 otherwise. */
export const exit = (deps: SessionDeps, input: CommitInput<EventRequest>) =>
  eventTransition(deps, 'exit', input, {
    load: async (tx, { db, session, now, ids }) => {
      // There is no client clock before Start; after it, the action time is what late events are judged by.
      // An ended session is left to the replay check: this may be an exit before Start, sent again.
      if (input.body.actionTime === null && session.status !== 'CREATED' && session.status !== 'ENDED') {
        throw new StudyError('VALIDATION_FAILED', 'An action time is required.');
      }
      return session.status === 'ENDED' ? null : readEnd(tx, db, session, 'EXITED', now, ids.event);
    },
    // An ended session never gets here: the guard refuses it first.
    change: (_, end) => ({ ...end!, events: end!.events.map((event) => ({ ...event, clientActionTime: input.body.actionTime })) }),
  });
