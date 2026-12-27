import { useEffect, useRef } from 'react';

/** Runs `save` when the page is hidden (also the last sign before a tab closes) and when the component is left. */
export function useLeaving(save: (unmounting: boolean) => void) {
  const latest = useRef(save);
  useEffect(() => { latest.current = save; });
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === 'hidden') latest.current(false); };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      latest.current(true);
    };
  }, []);
}
