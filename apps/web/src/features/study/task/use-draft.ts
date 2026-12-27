import { useEffect, useRef, useState } from 'react';
import type { SaveStatus } from '../layout/components';
import { StudyIdentityLost } from '../api/study-api';
import { studyConfig } from '../config';
import { useLeaving } from '../events/use-leaving';

export type DraftAck = { accepted: boolean; draftSeq: number };
export type PersistOptions = { onRetry: (error: unknown) => void; maxRetries?: number };

const sendsPerFlush = 3;
const retriesAfterLeaving = 2;

type Start<T> = { value: T; seq: number; savedSeq: number };
// This browser's last edit per question. A saved one stays too, because a copy the server read earlier may still be loading.
const edits = new Map<string, { value: unknown; seq: number }>();

/** The server's draft, or this browser's own newer edit. */
export function startingDraft<T>(key: string, value: T, savedSeq: number): Start<T> {
  const kept = edits.get(key) as { value: T; seq: number } | undefined;
  return kept && kept.seq > savedSeq ? { ...kept, savedSeq } : { value, seq: savedSeq, savedSeq };
}

export function useDraft<T>(key: string, start: Start<T>, persist: (value: T, seq: number, options: PersistOptions) => Promise<DraftAck>) {
  const [draft, setDraft] = useState(start.value);
  const [status, setStatus] = useState<SaveStatus>();
  const [identityLost, setIdentityLost] = useState(false);
  const value = useRef(start.value);
  const sequence = useRef(start.seq);
  const saved = useRef(start.savedSeq);
  const tail = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const left = useRef(false);
  const failing = useRef(false);
  const onFailing = useRef<(() => void) | undefined>(undefined);
  const persistRef = useRef(persist);
  useEffect(() => { persistRef.current = persist; }, [persist]);
  useLeaving((unmounting) => {
    left.current = unmounting;
    void flush().catch(() => {});
  });
  const saveKept = useRef(() => { if (saved.current !== sequence.current) void flush().catch(() => {}); });
  useEffect(() => {
    left.current = false;
    saveKept.current();
  }, []);

  function keep(seq: number) {
    sequence.current = seq;
    edits.set(key, { value: value.current, seq });
  }

  async function send() {
    if (saved.current === sequence.current) return;
    setStatus('saving');
    try {
      for (let sends = 1; ; sends++) {
        const seq = sequence.current;
        const ack = await persistRef.current(value.current, seq, {
          onRetry: (error) => {
            failing.current = !(error instanceof TypeError);
            if (failing.current) onFailing.current?.();
          },
          maxRetries: left.current ? retriesAfterLeaving : undefined,
        });
        failing.current = false;
        if (ack.accepted && ack.draftSeq === seq) {
          saved.current = seq;
          if (sequence.current === seq) setStatus('saved');
          return;
        }
        // The server already holds this number, usually because the reply to an earlier try was lost.
        // Send again under a higher one. After leaving, the held draft may be a newer one: keep it.
        if (left.current) saved.current = sequence.current;
        else keep(Math.max(sequence.current, ack.draftSeq + 1));
        if (left.current || sends === sendsPerFlush) throw new Error('Study draft version rejected');
      }
    } catch (error) {
      setStatus('unsaved');
      if (error instanceof StudyIdentityLost) setIdentityLost(true);
      throw error;
    }
  }

  function flush() {
    clearTimeout(timer.current);
    return tail.current = tail.current.catch(() => {}).then(send);
  }

  /**
   * Saves before a transition. A save the server keeps refusing holds it back only for a moment.
   * Without a network the transition could not be sent either, so the save goes first.
   */
  function settle() {
    return new Promise<void>((resolve, reject) => {
      let limit: ReturnType<typeof setTimeout> | undefined;
      const done = () => {
        clearTimeout(limit);
        onFailing.current = undefined;
        if (left.current) reject(new DOMException('Study page was left', 'AbortError'));
        else resolve();
      };
      onFailing.current = () => { limit ??= setTimeout(done, studyConfig.draftGiveUpMs); };
      if (failing.current) onFailing.current();
      flush().then(done, done);
    });
  }

  /** After a transition the server no longer takes this draft. A paused one is taken again after Resume. */
  function close(paused: boolean) {
    clearTimeout(timer.current);
    saved.current = sequence.current;
    if (!paused) edits.delete(key);
  }

  function update(next: T) {
    value.current = next;
    keep(sequence.current + 1);
    setDraft(next);
    setStatus('unsaved');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush().catch(() => {}); }, studyConfig.draftDebounceMs);
  }

  return { draft, current: value, status, identityLost, update, flush, settle, close };
}
