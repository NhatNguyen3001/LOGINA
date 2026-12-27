import { useContext, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SessionView, StudyRouteName } from '@logina/contracts/study';
import { studyConfig } from '../config';
import { StudyAuthRenewal, useStudyApi, useStudyConflict } from './provider';
import { applySession, studySessionKey } from './session';
import { StudyApiError, StudyIdentityLost, type RequestFor, type ResponseFor } from './study-api';

type RetryOptions = {
  backoffMs: readonly number[];
  signal?: AbortSignal;
  newKey?: () => string;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  renewToken?: () => Promise<void>;
  onRetry?: (error: unknown) => void;
  maxRetries?: number;
};

function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    function cancel() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

export async function runAction<T>(call: (key: string) => Promise<T>, options: RetryOptions): Promise<T> {
  const key = (options.newKey ?? (() => crypto.randomUUID()))();
  let renewed = false;
  let attempt = 0;
  for (;;) {
    options.signal?.throwIfAborted();
    try {
      return await call(key);
    } catch (failure) {
      let error: unknown = failure;
      if (options.signal?.aborted) throw options.signal.reason;
      if (error instanceof StudyApiError && error.status === 401) {
        if (renewed || !options.renewToken) throw new StudyIdentityLost();
        try {
          await options.renewToken();
          renewed = true;
          continue;
        } catch (renewal) {
          error = renewal;
        }
      }
      if (error instanceof StudyApiError ? !error.body.retryable : !(error instanceof TypeError)) throw error;
      if (options.maxRetries !== undefined && attempt >= options.maxRetries) throw error;
      options.onRetry?.(error);
      const base = options.backoffMs[Math.min(attempt++, options.backoffMs.length - 1)] ?? 1000;
      const floor = error instanceof StudyApiError ? error.retryAfterMs ?? 0 : 0;
      await (options.sleep ?? delay)(Math.max(floor, base * (0.8 + Math.random() * 0.4)), options.signal);
    }
  }
}

export function useStudyAction<N extends StudyRouteName>(route: N) {
  const api = useStudyApi();
  const query = useQueryClient();
  const renewToken = useContext(StudyAuthRenewal);
  const conflict = useStudyConflict();
  const ongoing = useRef<{ controller: AbortController; promise: Promise<ResponseFor<N>> } | null>(null);
  const retryAt = useRef(0);
  const [retrying, setRetrying] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => ongoing.current?.controller.abort(), []);

  function run(request: RequestFor<N>, options: { key?: string; maxRetries?: number; onRetry?: (error: unknown) => void } = {}) {
    if (ongoing.current) return ongoing.current.promise;
    const controller = new AbortController();
    setBusy(true);
    const promise = runAction(async (key) => {
      const wait = retryAt.current - performance.now();
      if (wait > 0) await delay(wait, controller.signal);
      try {
        return await api[route](request, key);
      } catch (error) {
        if (error instanceof StudyApiError && error.retryAfterMs) {
          retryAt.current = performance.now() + error.retryAfterMs;
        }
        throw error;
      }
    }, {
      backoffMs: studyConfig.retryBackoffMs,
      signal: controller.signal,
      renewToken,
      maxRetries: options.maxRetries,
      newKey: options.key ? () => options.key! : undefined,
      onRetry: (error) => { setRetrying(true); options.onRetry?.(error); },
    }).then(async (result) => {
      if (result && typeof result === 'object' && 'session' in result) {
        if (applySession(query, result.session as SessionView) === 'stale') {
          await query.invalidateQueries({ queryKey: studySessionKey });
        }
      }
      return result;
    }).catch(async (error: unknown) => {
      if (error instanceof StudyApiError && ['VERSION_CONFLICT', 'INVALID_PHASE', 'SESSION_PAUSED', 'ALREADY_EXISTS', 'SESSION_ENDED', 'SESSION_BLOCKED', 'RESOURCE_NOT_FOUND'].includes(error.body.code)) {
        await query.invalidateQueries({ queryKey: studySessionKey });
        if (error.body.code === 'VERSION_CONFLICT' && query.getQueryState(studySessionKey)?.status === 'success') conflict.announce();
      }
      throw error;
    }).finally(() => {
      if (ongoing.current?.controller === controller) ongoing.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        setRetrying(false);
      }
    });
    ongoing.current = { controller, promise };
    return promise;
  }
  return { run, busy, retrying };
}
