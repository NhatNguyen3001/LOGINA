import { useEffect, useRef, useState } from 'react';
import type { SaveStatus } from '../layout/components';
import { studyConfig } from '../config';

export type DraftAck = { accepted: boolean; draftSeq: number };

export function useDraft<T>(initial: T, initialSeq: number, persist: (value: T, seq: number) => Promise<DraftAck>) {
  const [draft, setDraft] = useState(initial);
  const [status, setStatus] = useState<SaveStatus>();
  const value = useRef(initial);
  const sequence = useRef(initialSeq);
  const saved = useRef(initialSeq);
  const tail = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  const persistRef = useRef(persist);
  useEffect(() => { persistRef.current = persist; }, [persist]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(timer.current); };
  }, []);

  function flush() {
    clearTimeout(timer.current);
    const send = tail.current.catch(() => {}).then(async () => {
      if (!mounted.current || saved.current === sequence.current) return;
      const seq = sequence.current;
      const snapshot = value.current;
      setStatus('saving');
      try {
        const ack = await persistRef.current(snapshot, seq);
        if (!ack.accepted || ack.draftSeq !== seq) {
          sequence.current = Math.max(sequence.current, ack.draftSeq + 1);
          throw new Error('Study draft version rejected');
        }
        saved.current = seq;
        if (mounted.current && sequence.current === seq) setStatus('saved');
      } catch (error) {
        if (mounted.current) setStatus('unsaved');
        throw error;
      }
    });
    tail.current = send;
    return send;
  }

  function update(next: T) {
    value.current = next;
    sequence.current++;
    setDraft(next);
    setStatus('unsaved');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush().catch(() => {}); }, studyConfig.draftDebounceMs);
  }

  return { draft, current: value, status, update, flush };
}
