import { Link } from '@tanstack/react-router';
import { History } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LangSwitch } from './LangSwitch';
import { ModeToggle } from './ModeToggle';
import { LegalFooter } from './LegalFooter';
import { PanelShell } from './PanelShell';
import { SwitchSide } from './SwitchSide';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface StudentShellProps {
  /** The page's own heading. A task has none here: its question is the heading. */
  title?: string;
  lesson?: string | undefined;
  /** What the phone bar names, when it is not the page title. */
  current?: string;
  progress?: ReactNode;
  reset?: ReactNode;
  footer?: ReactNode;
  /** A task with lesson material beside it gets a wider page. */
  wide?: boolean;
  children: ReactNode;
}

export function StudentShell({ title, lesson, current, progress, reset, footer, wide = false, children }: StudentShellProps) {
  const { t } = useTranslation();
  const panel = (
    <>
      {lesson ? <p className="stu-lesson">{lesson}</p> : null}
      {reset}
      {progress}
      <div className="stu-tools">
        <div className="stu-pair">
          <Link to="/s/assignments" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
            <History className="ico" aria-hidden="true" />
            {t('student.shell.runs')}
          </Link>
          <SwitchSide to="teacher" short />
        </div>
        <div className="prefs">
          <LangSwitch />
          <ModeToggle />
        </div>
      </div>
    </>
  );

  return (
    <PanelShell phoneTitle={current ?? title ?? lesson} label={t('student.shell.panel')} panel={panel}>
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
    </PanelShell>
  );
}
