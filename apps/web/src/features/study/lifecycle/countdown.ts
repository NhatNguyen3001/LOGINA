import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SessionView } from '@logina/contracts/study';
import { studySessionKey } from '../api/session';

export function remainingFromServer(expiresAt: string, serverNow: string, elapsed: number) {
  return Math.max(0, Date.parse(expiresAt) - Date.parse(serverNow) - elapsed);
}

export function useStudyCountdown(session: SessionView) {
  const client = useQueryClient();
  const { serverNow, expiresAt, status, sessionId } = session;
  const [remaining, setRemaining] = useState<number | null>(() => expiresAt ? remainingFromServer(expiresAt, serverNow, 0) : null);
  useEffect(() => {
    if (!expiresAt || status === 'ENDED') return;
    const start = performance.now();
    let expired = false;
    function tick() {
      const remaining = remainingFromServer(expiresAt!, serverNow, performance.now() - start);
      setRemaining(remaining);
      if (!remaining && !expired) {
        expired = true;
        void client.invalidateQueries({ queryKey: studySessionKey });
      }
    }
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [client, expiresAt, serverNow, status, sessionId]);
  return remaining;
}

export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  return online;
}
