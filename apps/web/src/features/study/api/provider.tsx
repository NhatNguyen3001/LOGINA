import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { StudyApi } from './study-api';

export const StudyAuthRenewal = createContext<(() => Promise<void>) | undefined>(undefined);
const StudyApiContext = createContext<StudyApi | null>(null);
const StudyConflict = createContext({ visible: false, announce: () => {} });

export function StudyApiProvider({ api, renewToken, children }: { api: StudyApi; renewToken?: () => Promise<void>; children: ReactNode }) {
  const [notice, setNotice] = useState(0);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(0), 6000);
    return () => clearTimeout(id);
  }, [notice]);
  return (
    <StudyApiContext.Provider value={api}>
      <StudyAuthRenewal.Provider value={renewToken}>
        <StudyConflict.Provider value={{ visible: notice > 0, announce: () => setNotice((count) => count + 1) }}>
          {children}
        </StudyConflict.Provider>
      </StudyAuthRenewal.Provider>
    </StudyApiContext.Provider>
  );
}

export function useStudyConflict() {
  return useContext(StudyConflict);
}

export function useStudyApi() {
  const api = useContext(StudyApiContext);
  if (!api) throw new Error('StudyApiProvider is required');
  return api;
}
