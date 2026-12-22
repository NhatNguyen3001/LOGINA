import { rateLimits, runStudyTx } from '@logina/db/study';
import type { Firestore } from 'firebase-admin/firestore';
import { hashAddress } from '../../services/limits.js';

export type StudyRateAction = 'STUDY_SESSION_CREATE' | 'STUDY_EVENTS';

const WINDOW_SECONDS: Record<StudyRateAction, number> = { STUDY_SESSION_CREATE: 3600, STUDY_EVENTS: 60 };

/** Keeps the hackathon's 429 body, with the study's action name. */
export class StudyRateLimited extends Error {
  readonly retryAfterSeconds: number;

  constructor(
    readonly action: StudyRateAction,
    readonly resetsAt: Date,
    now: Date,
  ) {
    super('RATE_LIMITED');
    this.retryAfterSeconds = Math.ceil((resetsAt.getTime() - now.getTime()) / 1000);
  }
}

export interface RateKeys {
  studyId: string;
  uid: string;
  address?: string | undefined;
  now: Date;
}

const windowEnd = (action: StudyRateAction, now: Date): Date => {
  const ms = WINDOW_SECONDS[action] * 1000;
  return new Date((Math.floor(now.getTime() / ms) + 1) * ms);
};

/** The counter names of this window: the UID's first, then the address's when there is one. */
export function rateLimitScopes(action: StudyRateAction, { studyId, uid, address, now }: RateKeys): string[] {
  const scope = (kind: 'u' | 'a', key: string) => `${studyId}:${action}:${kind}:${key}:${windowEnd(action, now).getTime()}`;
  return [scope('u', uid), ...(address ? [scope('a', hashAddress(address))] : [])];
}

/** Gives back what `consumeRate` took with the same keys, for a request the server itself failed. */
export async function refundRate(db: Firestore, action: StudyRateAction, keys: RateKeys): Promise<void> {
  const expireAt = windowEnd(action, keys.now).toISOString();
  const scopes = rateLimitScopes(action, keys);
  await runStudyTx(db, async (tx) => {
    const counts: number[] = [];
    for (const scope of scopes) counts.push((await rateLimits.get(db, [scope], tx))?.count ?? 0);
    scopes.forEach((scope, i) => rateLimits.set(tx, db, [scope], { count: Math.max(0, counts[i]! - 1), expireAt }));
  });
}

/** Both counters have room or neither is spent. Without an address only the UID's is counted. */
export async function consumeRate(db: Firestore, action: StudyRateAction, max: { perUid: number; perAddress?: number }, keys: RateKeys): Promise<void> {
  const limits = [max.perUid, max.perAddress];
  const resetsAt = windowEnd(action, keys.now);
  const scopes = rateLimitScopes(action, keys);
  const allowed = await runStudyTx(db, async (tx) => {
    const counts: number[] = [];
    for (const scope of scopes) counts.push((await rateLimits.get(db, [scope], tx))?.count ?? 0);
    if (counts.some((count, i) => count >= limits[i]!)) return false;
    scopes.forEach((scope, i) => rateLimits.set(tx, db, [scope], { count: counts[i]! + 1, expireAt: resetsAt.toISOString() }));
    return true;
  });
  if (!allowed) throw new StudyRateLimited(action, resetsAt, keys.now);
}
