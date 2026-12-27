import type { ReactNode } from 'react';
import type { SessionView } from '@logina/contracts/study';
import { Button } from '@/components/ui/button';
import { useStudyText } from '../i18n';
import { StudyLayout } from '../layout/StudyLayout';
import { StudyProgress } from '../layout/StudyProgress';
import { StatusNote } from '../layout/components';
import { ExitDialogScreen } from '../screens/system';
import { useStudyCountdown } from './countdown';

export function StudyWorkLayout({ session, index, total, disabled, onPause, onExit, children }: {
  session: SessionView;
  index: number;
  total: number;
  disabled?: boolean;
  onPause: () => void;
  onExit: () => void;
  children: ReactNode;
}) {
  const studyText = useStudyText();
  const ms = useStudyCountdown(session);
  const minutes = ms === null ? null : Math.ceil(ms / 60_000);
  const warning = minutes === null || minutes > 30 ? null : minutes > 10 ? 30 : minutes > 5 ? 10 : 5;
  return (
    <StudyLayout footer={false}
      progress={<StudyProgress current={index} total={total}>
        {warning !== null && <small>{studyText('study.time.minutes', { count: minutes ?? 0 })}</small>}
      </StudyProgress>}
      pause={<Button variant="secondary" disabled={disabled} onClick={onPause}>{studyText('study.common.pause')}</Button>}
      exit={<ExitDialogScreen onExit={onExit} disabled={disabled} />}>
      {warning !== null && <StatusNote announce>{studyText('study.time.warning', { count: warning })}</StatusNote>}
      {children}
    </StudyLayout>
  );
}
