import { useEffect, useState } from 'react';

type State = 'waiting' | 'editing' | 'other';

export function useEditLock(sessionId: string | undefined) {
  const [state, setState] = useState<State>('waiting');
  const [takeoverRequested, setTakeoverRequested] = useState(false);
  useEffect(() => {
    if (!sessionId || !navigator.locks) return;
    const controller = new AbortController();
    let released = false;
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    queueMicrotask(() => {
      if (released) return;
      const options = takeoverRequested ? { signal: controller.signal } : { ifAvailable: true };
      void navigator.locks.request('study-edit-' + sessionId, options, async (lock) => {
        if (released) return;
        setState(lock ? 'editing' : 'other');
        if (lock) await held;
      }).catch(() => { if (!released) setState('other'); });
    });
    return () => { released = true; controller.abort(); release(); };
  }, [sessionId, takeoverRequested]);

  return {
    state: !navigator.locks ? 'editing' : state,
    retry: () => setTakeoverRequested(true),
  };
}
