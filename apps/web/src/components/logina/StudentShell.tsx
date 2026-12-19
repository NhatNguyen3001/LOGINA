import { useNavigate } from '@tanstack/react-router';
import { ExternalLink, History, RotateCcw } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LegalFooter } from './LegalFooter';
import { ResetRun } from './ResetRun';
import { TopBar } from './TopBar';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

interface StudentShellProps {
  /** The page's own heading. A task has none here: its question is the heading. */
  title?: string;
  lesson?: string | undefined;
  /** The task tracker, on pages that belong to a run. */
  progress?: ReactNode;
  /** Set on a task page: the menu then offers to start the run again. */
  resetAttemptId?: string;
  footer?: ReactNode;
  /** A task with lesson material beside it gets a wider page. */
  wide?: boolean;
  children: ReactNode;
}

export function StudentShell({ title, lesson, progress, resetAttemptId, footer, wide = false, children }: StudentShellProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const more = useRef<HTMLButtonElement>(null);

  return (
    <div className="sb-app">
      <TopBar
        lesson={lesson}
        progress={progress}
        moreRef={more}
        menu={(
          <>
            <DropdownMenuItem onSelect={() => void navigate({ to: '/s/assignments' })}>
              <History aria-hidden="true" />
              {t('student.shell.runs')}
            </DropdownMenuItem>
            {resetAttemptId ? (
              <DropdownMenuItem onSelect={() => setAsking(true)}>
                <RotateCcw aria-hidden="true" />
                {t('student.shell.reset')}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem aria-label={t('common.openTeacherViewFull')} onSelect={() => window.open('/t/lessons', '_blank', 'noopener')}>
              <ExternalLink aria-hidden="true" />
              {t('common.openTeacherView')}
            </DropdownMenuItem>
          </>
        )}
      />
      <main className={cn('stu-in stu-body w-full grow', wide && 'fl-wide')}>
        {title ? <h1 className="h1">{title}</h1> : null}
        {children}
      </main>
      {footer ? (
        <footer className="stu-foot">
          <div className="stu-in row">{footer}</div>
        </footer>
      ) : null}
      <LegalFooter />
      {resetAttemptId ? <ResetRun attemptId={resetAttemptId} open={asking} onOpenChange={setAsking} onClosed={() => more.current?.focus()} /> : null}
    </div>
  );
}
