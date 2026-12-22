import { useEffect, useState, type RefObject } from 'react';
import type { ClientEvent } from '@logina/contracts/study';
import { readStudyClock, type ClockTime } from './clock';
import type { EventInput } from './outbox';

type Display = Extract<ClientEvent['eventType'], 'TASK_DISPLAYED' | 'CHALLENGE_DISPLAYED' | 'EVALUATION_DISPLAYED'>;

export function useStudyDisplay(
  root: RefObject<HTMLElement | null>,
  type: Display | null,
  attemptId: string,
  assignmentId: string | undefined,
  emit: (input: EventInput, time?: ClockTime, display?: boolean) => Promise<unknown>,
) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!type || !root.current) return;
    let active = true;
    let frame: number | undefined;
    const started = performance.now();
    const assets = type === 'TASK_DISPLAYED' ? [...root.current.querySelectorAll('img')] : [];
    const alreadyFailed = type === 'TASK_DISPLAYED' ? root.current.querySelectorAll('[data-study-asset-failed]').length : 0;
    void Promise.allSettled(assets.map((img) => img.decode())).then((results) => {
      if (!active) return;
      const evidenceLoadMs = Math.max(0, Math.round(performance.now() - started));
      frame = requestAnimationFrame(() => {
        if (!active) return;
        const time = readStudyClock();
        if (type === 'TASK_DISPLAYED') {
          void emit({ attemptId, phase: 'INITIAL', eventType: type,
            payload: { displayOrdinal: 1, evidenceLoadMs, assetsFailed: alreadyFailed + results.filter((asset) => asset.status === 'rejected').length },
          }, time, true);
        } else if (assignmentId) {
          const payload = { assignmentId, displayOrdinal: 1 };
          const input: EventInput = type === 'CHALLENGE_DISPLAYED'
            ? { attemptId, phase: 'RECONSIDERATION', eventType: type, payload }
            : { attemptId, phase: 'EVALUATION', eventType: type, payload };
          void emit(input, time, true);
        }
        setReady(true);
      });
    });
    return () => {
      active = false;
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [root, type, attemptId, assignmentId, emit]);
  return ready;
}
