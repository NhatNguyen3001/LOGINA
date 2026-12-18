import { useQuery } from '@tanstack/react-query';
import { Navigate, useNavigate } from '@tanstack/react-router';
import { LoadFailed } from '@/components/logina/LoadFailed';
import { LoadingSkeleton } from '@/components/logina/LoadingSkeleton';
import { StudentShell } from '@/components/logina/StudentShell';
import { getMe } from '@/lib/api';
import { qk } from '@/lib/query';
import { Consent } from './Consent';

/** The consent address. While research is off there is nothing to agree to, so the student moves straight on. */
export function ConsentRoute() {
  const navigate = useNavigate();
  const me = useQuery({ queryKey: qk.me(), queryFn: getMe });
  if (!me.data && me.isError) {
    return (
      <StudentShell>
        <LoadFailed error={me.error} onRetry={() => void me.refetch()} />
      </StudentShell>
    );
  }
  if (!me.data) return <div className="p-6"><LoadingSkeleton /></div>;
  if (!me.data.researchEnabled) return <Navigate to="/s/assignments" replace />;
  return <Consent onDone={() => void navigate({ to: '/s/assignments' })} />;
}
