import { useEffect, useMemo } from 'react';
import { useStudyApi } from '../api/provider';
import { studyConfig } from '../config';
import type { ClockTime } from './clock';
import { StudyOutbox, type EventInput } from './outbox';

const outboxes = new Map<string, StudyOutbox>();

export function studyOutbox(sessionId: string) {
  let outbox = outboxes.get(sessionId);
  if (!outbox) {
    outbox = new StudyOutbox(sessionId);
    outboxes.set(sessionId, outbox);
  }
  return outbox;
}

export function useStudyEvents(sessionId: string, enabled = true) {
  const api = useStudyApi();
  const outbox = studyOutbox(sessionId);

  useEffect(() => {
    if (!enabled) return;
    const flush = () => { void outbox.flush(api); };
    const timer = setInterval(flush, studyConfig.eventFlushMs);
    window.addEventListener('online', flush);
    return () => { clearInterval(timer); window.removeEventListener('online', flush); };
  }, [api, enabled, outbox]);

  return useMemo(() => ({
    outbox,
    emit(input: EventInput, time?: ClockTime, display = false) {
      return outbox.emit(input, time, display).then((event) => {
        if (event) void outbox.flushIfFull(api);
        return event;
      });
    },
  }), [api, outbox]);
}
