import { useSyncExternalStore } from 'react';

/** The server sleeps when nobody uses LOGINA. These say how far along a wake-up is, for the person waiting on it. */
export type Wake = 'idle' | 'waking' | 'slow';

const WAKING_AFTER_MS = 2000;
const SLOW_AFTER_MS = 15_000;
/** Shorter than the time Cloud Run keeps an unused server, so a slow reply inside it is slow work, not a wake-up. */
const AWAKE_FOR_MS = 10 * 60 * 1000;

let wake: Wake = 'idle';
let waiting = 0;
let answeredAt = -Infinity;
let timers: ReturnType<typeof setTimeout>[] = [];
const listeners = new Set<() => void>();

function setWake(value: Wake): void {
  if (wake === value) return;
  wake = value;
  listeners.forEach((listener) => listener());
}

function settle(): void {
  timers.forEach(clearTimeout);
  timers = [];
  setWake('idle');
}

const isAwake = (): boolean => Date.now() - answeredAt < AWAKE_FOR_MS;

/** Times a request to a server that may be asleep. The first answer to any request ends the wait for all of them. */
export async function trackWake(send: () => Promise<Response>): Promise<Response> {
  waiting += 1;
  if (!isAwake() && timers.length === 0) {
    timers = [setTimeout(() => setWake('waking'), WAKING_AFTER_MS), setTimeout(() => setWake('slow'), SLOW_AFTER_MS)];
  }
  try {
    const response = await send();
    if (response.status < 500) {
      answeredAt = Date.now();
      settle();
    }
    return response;
  } finally {
    waiting -= 1;
    if (waiting === 0) settle();
  }
}

/** Starts the server while the visitor is still reading. Nobody is waiting on it, so a failure is left to the next real request. */
export function wakeServer(): void {
  if (isAwake() || waiting > 0) return;
  void trackWake(() => fetch('/api/v1/health', { cache: 'no-store' })).catch(() => {});
}

export function resetWake(): void {
  answeredAt = -Infinity;
  settle();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useWake = (): Wake => useSyncExternalStore(subscribe, () => wake);
