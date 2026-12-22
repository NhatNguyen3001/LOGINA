import { useContext } from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { SessionView } from '@logina/contracts/study';
import { StudyAuthRenewal, useStudyApi } from './provider';
import { StudyApiError, StudyIdentityLost, type StudyApi } from './study-api';

export const studySessionKey = ['study', 'session'] as const;

export async function fetchStudySession(api: StudyApi, renew?: () => Promise<void>) {
  try {
    try {
      return (await api.getSession()).session;
    } catch (error) {
      if (!(error instanceof StudyApiError) || error.status !== 401 || !renew) throw error;
      await renew();
      return (await api.getSession()).session;
    }
  } catch (error) {
    if (error instanceof StudyApiError && error.body.code === 'SESSION_NOT_FOUND') return null;
    if (error instanceof StudyApiError && error.status === 401) throw new StudyIdentityLost();
    throw error;
  }
}

export function useStudySession() {
  const api = useStudyApi();
  const renew = useContext(StudyAuthRenewal);
  return useQuery({
    queryKey: studySessionKey,
    queryFn: () => fetchStudySession(api, renew),
    retry: false,
    staleTime: 5000,
    structuralSharing: (previous, next) => {
      const old = previous as SessionView | null | undefined;
      const current = next as SessionView | null;
      if (old && current && old.sessionId === current.sessionId && old.stateVersion > current.stateVersion) return old;
      return current;
    },
  });
}

export function applySession(query: QueryClient, next: SessionView) {
  const current = query.getQueryData<SessionView | null>(studySessionKey);
  if (current?.sessionId === next.sessionId && next.stateVersion < current.stateVersion) {
    return 'stale' as const;
  }
  if (!current && query.isFetching({ queryKey: studySessionKey, exact: true })) {
    void query.cancelQueries({ queryKey: studySessionKey, exact: true }, { revert: false });
  }
  query.setQueryData(studySessionKey, next);
  return 'applied' as const;
}
