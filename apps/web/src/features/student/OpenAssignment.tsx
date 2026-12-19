import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadFailed } from '@/components/logina/LoadFailed';
import { LoadingSkeleton } from '@/components/logina/LoadingSkeleton';
import { StudentShell } from '@/components/logina/StudentShell';
import { useSessionLocale } from '@/lib/use-session-locale';
import { ApiError, getMe, newKey, startAttempt } from '@/lib/api';
import { qk } from '@/lib/query';
import { Consent } from './Consent';
import { buttonVariants } from '@/components/ui/button';

/** Consent comes first only while research is on; then the attempt starts or resumes at its first open task. */
export function OpenAssignment() {
  const { t } = useTranslation();
  const { id } = useParams({ strict: false }) as { id: string };
  useSessionLocale();

  /** Stays true after the choice is saved, so the participant code is on screen until they continue. */
  const [consenting, setConsenting] = useState(false);
  const me = useQuery({ queryKey: qk.me(), queryFn: getMe });
  /** With research off there is nothing to agree to: the consent step is skipped, and the server refuses a consent answer, so none is stored. */
  const needsConsent = Boolean(me.data?.consentRequired && me.data.researchEnabled);
  if (needsConsent && !consenting) setConsenting(true);
  const ready = me.data ? !needsConsent && !consenting : false;
  const attempt = useQuery({ queryKey: ['start-attempt', id], queryFn: () => startAttempt(id, newKey()), enabled: ready, gcTime: 0 });

  if (consenting) return <Consent onDone={() => setConsenting(false)} />;

  if (attempt.isError) {
    if (attempt.error instanceof ApiError && attempt.error.status === 404) {
      return (
        <StudentShell title={t('student.linkGone')}>
          <p className="s13 sec">{t('student.linkGoneWhy')}</p>
          <Link to="/s/assignments" className={buttonVariants()}>{t('student.backToSets')}</Link>
        </StudentShell>
      );
    }
    return (
      <StudentShell>
        <LoadFailed error={attempt.error} onRetry={() => void attempt.refetch()} />
      </StudentShell>
    );
  }
  if (!attempt.data) return <div className="p-6"><LoadingSkeleton /></div>;

  const { attemptId, status, slots } = attempt.data;
  if (status === 'COMPLETE') return <Navigate to="/s/attempts/$id/results" params={{ id: attemptId }} replace />;
  const next = slots.find((s) => s.phase !== 'SUBMITTED') ?? slots[0]!;
  return <Navigate to="/s/attempts/$id/$slot" params={{ id: attemptId, slot: next.slot }} replace />;
}
