import { useEffect, useState } from 'react';

type State = 'waiting' | 'editing' | 'other';

export function useEditLock(sessionId: string | undefined) {
  const [state, setState] = useState<State>('waiting');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!sessionId || !navigator.locks) return;
    let released = false;
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    queueMicrotask(() => {
      if (released) return;
      void navigator.locks.request('study-edit-' + sessionId, { ifAvailable: true }, async (lock) => {
        if (released) return;
        setState(lock ? 'editing' : 'other');
        if (lock) await held;
      }).catch(() => { if (!released) setState('other'); });
    });
    return () => { released = true; release(); };
  }, [sessionId, attempt]);

  return {
    state: !navigator.locks ? 'editing' : state,
    retry: () => { setState('waiting'); setAttempt((value) => value + 1); },
  };
}
