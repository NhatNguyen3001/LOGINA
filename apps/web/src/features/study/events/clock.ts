import type { ClientActionTime } from '@logina/contracts/study';

export type ClockTime = Pick<ClientActionTime, 'clockSegmentId' | 'elapsedMs' | 'clientTimestamp'>;
let segment: string | undefined;
let origin = 0;

if (typeof window !== 'undefined') {
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      segment = undefined;
      origin = performance.now();
    }
  });
}

export function readStudyClock(): ClockTime {
  segment ??= crypto.randomUUID();
  return { clockSegmentId: segment, elapsedMs: Math.max(0, Math.round(performance.now() - origin)), clientTimestamp: new Date().toISOString() };
}
