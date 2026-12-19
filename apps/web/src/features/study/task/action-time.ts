import type { ClientActionTime } from '@logina/contracts/study';

let segment: string | undefined;
const epochBySession = new Map<string, string>();

export function captureActionTime(sessionId: string): ClientActionTime {
  segment ??= crypto.randomUUID();
  const epoch = epochBySession.get(sessionId) ?? crypto.randomUUID();
  epochBySession.set(sessionId, epoch);
  return {
    clockSegmentId: segment,
    sequenceEpochId: epoch,
    elapsedMs: Math.round(performance.now()),
    clientTimestamp: new Date().toISOString(),
    lastAllocatedSequence: 0,
  };
}
