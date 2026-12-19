import { createContext, useContext, type ReactNode } from 'react';
import type { StudyApi } from './study-api';

export const StudyAuthRenewal = createContext<(() => Promise<void>) | undefined>(undefined);
const StudyApiContext = createContext<StudyApi | null>(null);

export function StudyApiProvider({ api, renewToken, children }: { api: StudyApi; renewToken?: () => Promise<void>; children: ReactNode }) {
  return <StudyApiContext.Provider value={api}><StudyAuthRenewal.Provider value={renewToken}>{children}</StudyAuthRenewal.Provider></StudyApiContext.Provider>;
}

export function useStudyApi() {
  const api = useContext(StudyApiContext);
  if (!api) throw new Error('StudyApiProvider is required');
  return api;
}
