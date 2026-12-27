import { Navigate, useLocation } from '@tanstack/react-router';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { routeFor, type SessionView } from '@logina/contracts/study';
import { StudyLayout } from '../layout/StudyLayout';
import { SystemScreen } from '../screens/system';
import { IdentityNotice } from '../screens/identity';
import { useStudySession } from './session';
import { StudyIdentityLost } from './study-api';

/** `informationVersion` is the information sheet that was on screen when the participant continued. */
type Eligibility = { isAdult: boolean; isUniversityStudent: boolean; informationVersion: string };
export const EntryContext = createContext<{ eligibility: Eligibility | null; setEligibility: (answer: Eligibility | null) => void }>({
  eligibility: null, setEligibility: () => {},
});

export function StudyEntryProvider({ children }: { children: ReactNode }) {
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  return <EntryContext.Provider value={{ eligibility, setEligibility }}>{children}</EntryContext.Provider>;
}

export function redirectForStudy(path: string, session: SessionView | null, eligibility: Omit<Eligibility, 'informationVersion'> | null) {
  if (path === '/privacy' || path === '/study/about' || path === '/study/_gallery') return null;
  if (path === '/study/consent' && !session && eligibility?.isAdult && eligibility.isUniversityStudent) return null;
  const canonical = routeFor(session);
  return canonical === path ? null : canonical;
}

export function StudyRouteGuard({ children }: { children: ReactNode }) {
  const path = useLocation({ select: (location) => location.pathname });
  const { eligibility } = useContext(EntryContext);
  const session = useStudySession();
  if (session.isPending) return <StudyLayout><SystemScreen state="loading" standalone /></StudyLayout>;
  if (session.error instanceof StudyIdentityLost || (session.isError && session.data === undefined)) {
    return <StudyLayout>{session.error instanceof StudyIdentityLost ? <IdentityNotice /> : <SystemScreen state="error" onRetry={() => void session.refetch()} />}</StudyLayout>;
  }
  const redirect = redirectForStudy(path, session.data ?? null, eligibility);
  return redirect ? <Navigate to={redirect} replace /> : children;
}
