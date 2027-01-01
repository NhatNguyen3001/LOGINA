import { Link } from '@tanstack/react-router';
import { Action, Cancel } from '@radix-ui/react-alert-dialog';
import { LogOut, PanelsTopLeft } from 'lucide-react';
import { useWake } from '../api/server-wake';
import { useStudyText } from '../i18n';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { StatusNote } from '../layout/components';

export function ExitDialogScreen({ instructions = false, initialOpen = false, onExit, disabled }: { instructions?: boolean; initialOpen?: boolean; onExit?: () => void; disabled?: boolean }) {
  const studyText = useStudyText();
  return (
    <AlertDialog defaultOpen={initialOpen}>
      <AlertDialogTrigger asChild><Button variant="secondary" disabled={disabled}><LogOut aria-hidden />{studyText('study.common.exit')}</Button></AlertDialogTrigger>
      <AlertDialogContent className="study-dialog">
        <AlertDialogTitle>{studyText('study.exit.title')}</AlertDialogTitle>
        <AlertDialogDescription>{studyText('study.exit.cannotContinue')} {!instructions && studyText('study.exit.debrief')} {studyText('study.exit.withdrawal')}</AlertDialogDescription>
        <Link to="/study/about">{studyText('study.common.about')}</Link>
        <AlertDialogFooter className="study-exit-actions">
          <Action asChild><Button variant="secondary" onClick={onExit}>{studyText('study.common.exit')}</Button></Action>
          <Cancel asChild><Button>{studyText('study.exit.stay')}</Button></Cancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

type State = 'offline' | 'otherTab' | 'conflict' | 'identity' | 'closed' | 'notFound' | 'error' | 'loading';

export function SkipDialog({ evaluation = false, disabled, onSkip }: { evaluation?: boolean; disabled?: boolean; onSkip: () => void }) {
  const studyText = useStudyText();
  const label = studyText(evaluation ? 'study.evaluation.skip' : 'study.task.skip');
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild><Button variant="secondary" disabled={disabled}>{label}</Button></AlertDialogTrigger>
      <AlertDialogContent className="study-dialog">
        <AlertDialogTitle>{label}</AlertDialogTitle>
        <AlertDialogDescription>{studyText(evaluation ? 'study.evaluation.skipConfirm' : 'study.task.skipConfirm')}</AlertDialogDescription>
        <AlertDialogFooter>
          <Action asChild><Button variant="secondary" onClick={onSkip}>{label}</Button></Action>
          <AlertDialogCancel>{studyText('study.exit.stay')}</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function SystemScreen({ state, savedTime, onRetry, standalone = false, contact }: { state: State; savedTime?: string; onRetry?: () => void; standalone?: boolean; contact?: string }) {
  const studyText = useStudyText();
  const wake = useWake();
  if (state === 'loading') {
    return (
      <div className="study-stack">
        <div role="status" className="sr-only">
          {standalone ? <h1>{studyText('study.state.loading')}</h1> : studyText('study.state.loading')}
        </div>
        <div role="status">
          {wake !== 'idle' && <StatusNote>{studyText(wake === 'slow' ? 'study.state.wakingSlow' : 'study.state.waking')}</StatusNote>}
        </div>
        <div className="study-skeleton study-skeleton-title" aria-hidden />
        {[0, 1, 2].map((item) => <div key={item} className="study-skeleton" aria-hidden />)}
      </div>
    );
  }
  if (state === 'conflict') return <StatusNote announce>{studyText('study.state.conflict')}</StatusNote>;
  if (state === 'offline') {
    return (
      <StatusNote warning>
        <p role="status"><strong>{studyText('study.state.offline')}</strong>{savedTime && <span className="study-muted">{studyText('study.state.lastSaved', { time: savedTime })}</span>}</p>
        <Button variant="secondary" onClick={onRetry}>{studyText('study.state.retryNow')}</Button>
      </StatusNote>
    );
  }
  return (
    <section className="study-card study-center">
      {state === 'otherTab' && <PanelsTopLeft aria-hidden />}
      <h1>{studyText(`study.state.${state}`)}</h1>
      {state === 'otherTab' && <><p>{studyText('study.state.otherTabHint')}</p><Button variant="secondary" onClick={onRetry}>{studyText('study.state.useTab')}</Button></>}
      {state === 'identity' && <><p>{studyText('study.state.identityHint')}</p><p>{studyText('study.state.identityCode')}</p>
        {contact && <p>{studyText('study.common.contact', { contact })}</p>}</>}
      {state === 'closed' && <p>{studyText('study.landing.thanks')}.</p>}
      {(state === 'identity' || state === 'closed') && <Link to="/study/about">{studyText('study.common.about')}</Link>}
      {state === 'notFound' && <Link to="/study">{studyText('study.state.back')}</Link>}
      {state === 'error' && <><p>{studyText('study.state.errorHint')}</p><Button onClick={onRetry ?? (() => window.location.reload())}>{studyText('study.state.reload')}</Button></>}
    </section>
  );
}
