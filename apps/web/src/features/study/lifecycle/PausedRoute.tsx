import { IdentityNotice } from '../screens/identity';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useStudyAction } from '../api/actions';
import { useStudyApi } from '../api/provider';
import { useStudySession } from '../api/session';
import { StudyIdentityLost } from '../api/study-api';
import { readStudyClock } from '../events/clock';
import { useStudyEvents } from '../events/use-study-events';
import { useStudyText } from '../i18n';
import { StudyLayout } from '../layout/StudyLayout';
import { StatusNote } from '../layout/components';
import { ResourceState } from '../screens/entry-routes';
import { PausedScreen } from '../screens/task';
import { SystemScreen } from '../screens/system';
import { useEditLock } from '../task/use-edit-lock';
import { useOnline, useStudyCountdown } from './countdown';

export function PausedRoute() {
  const { data: session } = useStudySession();
  const editing = useEditLock(session?.sessionId);
  if (editing.state === 'other') return <StudyLayout><SystemScreen state="otherTab" onRetry={editing.retry} /></StudyLayout>;
  if (!session || editing.state !== 'editing') return <StudyLayout><SystemScreen state="loading" standalone /></StudyLayout>;
  return <PausedView session={session} />;
}

function PausedView({ session }: { session: NonNullable<ReturnType<typeof useStudySession>['data']> }) {
  const api = useStudyApi();
  const events = useStudyEvents(session.sessionId);
  const studyText = useStudyText();
  const remaining = useStudyCountdown(session);
  const online = useOnline();
  const resume = useStudyAction('resume');
  const exit = useStudyAction('exit');
  const code = useQuery({ queryKey: ['study', 'code', session.sessionId], queryFn: () => api.getCode(), retry: false });
  const action = useMutation({
    mutationFn: async ({ leaving, time }: { leaving: boolean; time: ReturnType<typeof readStudyClock> }) => {
      const baseVersion = session.stateVersion;
      if (!leaving) {
        await resume.run({ baseVersion, actionTime: await events.outbox.highWater(time) });
        return;
      }
      const prepared = await events.outbox.prepare(session.currentAttemptId ?? session.currentEvaluationAttemptId, time);
      try {
        const result = await exit.run({ baseVersion, ...prepared });
        await events.outbox.finish(prepared.pendingEvents, result.eventAck);
        void events.outbox.flush(api);
      } catch (error) {
        await events.outbox.finish(prepared.pendingEvents);
        throw error;
      }
    },
  });
  if (action.error instanceof StudyIdentityLost) return <StudyLayout><IdentityNotice /></StudyLayout>;
  if (!code.data) return <StudyLayout><ResourceState query={code} /></StudyLayout>;
  const minutes = Math.max(0, Math.ceil((remaining ?? 0) / 60_000));
  const hours = Math.floor(minutes / 60);
  const time = hours ? studyText('study.time.hoursAndMinutes', { hours, minutes: minutes % 60 }) : studyText('study.time.minutesOnly', { count: minutes });
  return (
    <StudyLayout footer={false}>
      {(!online || resume.retrying || exit.retrying) && <StatusNote warning announce>{studyText('study.state.offline')}</StatusNote>}
      {action.isError && <StatusNote warning announce>{studyText('study.state.error')}</StatusNote>}
      <PausedScreen code={code.data.participantCode} time={time} disabled={action.isPending}
        onResume={() => action.mutate({ leaving: false, time: readStudyClock() })} onExit={() => action.mutate({ leaving: true, time: readStudyClock() })} />
    </StudyLayout>
  );
}
