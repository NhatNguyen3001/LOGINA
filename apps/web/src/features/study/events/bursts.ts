import { studyConfig } from '../config';
import { readStudyClock, type ClockTime } from './clock';

type Burst = { previous: string; value: string; time: ClockTime; timer: ReturnType<typeof setTimeout> };

export class EditBursts {
  private pending = new Map<string, Burst>();

  constructor(
    private onEnd: (key: string, previous: string, value: string, time: ClockTime) => void,
    private delay = studyConfig.q5IdleMs,
  ) {}

  record(key: string, previous: string, value: string, time = readStudyClock()) {
    const existing = this.pending.get(key);
    if (existing) clearTimeout(existing.timer);
    this.pending.set(key, {
      previous: existing?.previous ?? previous, value, time,
      timer: setTimeout(() => this.flush(key), this.delay),
    });
  }

  flush(key: string) {
    const burst = this.pending.get(key);
    if (!burst) return;
    clearTimeout(burst.timer);
    this.pending.delete(key);
    if (burst.previous !== burst.value) this.onEnd(key, burst.previous, burst.value, burst.time);
  }

  flushAll() {
    for (const key of this.pending.keys()) this.flush(key);
  }

  clear() {
    for (const burst of this.pending.values()) clearTimeout(burst.timer);
    this.pending.clear();
  }
}
