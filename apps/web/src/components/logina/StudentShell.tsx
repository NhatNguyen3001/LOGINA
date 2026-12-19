import { useNavigate } from '@tanstack/react-router';
import { Ellipsis, ExternalLink, History, RotateCcw } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LANGS, LangSwitch } from './LangSwitch';
import { LegalFooter } from './LegalFooter';
import { HomeLogo } from './Logo';
import { ModeToggle, THEMES } from './ModeToggle';
import { ResetRun } from './ResetRun';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { switchLanguage, useSwitchState, type Lang } from '@/i18n';
import { setTheme, useTheme, type Theme } from '@/lib/theme';
import { useMedia } from '@/lib/use-media';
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

/** On a phone the bar has no room for these, so the menu carries them. */
function Preferences() {
  const { t, i18n } = useTranslation();
  const { to: switchingTo, failed } = useSwitchState();
  const theme = useTheme();
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{t('common.language')}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={switchingTo ?? i18n.language}
        onValueChange={(value) => {
          if (switchingTo === null) void switchLanguage(value as Lang);
        }}
      >
        {LANGS.map(({ lang, label }) => (
          <DropdownMenuRadioItem key={lang} value={lang} lang={lang} className="min-h-11">{label}</DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      {failed ? <p role="alert" className="lang-failed sb-menu-failed">{t('common.langFailed')}</p> : null}
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{t('common.theme.label')}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={theme} onValueChange={(value) => setTheme(value as Theme)}>
        {THEMES.map(({ theme: option, icon: Icon }) => (
          <DropdownMenuRadioItem key={option} value={option} className="min-h-11">
            <Icon aria-hidden="true" />
            {t(`common.theme.${option}`)}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
}

/** One bar on every student page: where the student is, and the few things they rarely need behind "More". */
export function StudentShell({ title, lesson, progress, resetAttemptId, footer, wide = false, children }: StudentShellProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const phone = useMedia('(max-width: 860px)');
  const tight = useMedia('(max-width: 1100px)');
  const [asking, setAsking] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const teacherLabel = t('common.openTeacherViewFull');

  return (
    <div className="sb-app">
      <header className="sb-top">
        <div className="sb-start">
          <HomeLogo />
          {lesson && !tight ? <span className="sb-lesson">{lesson}</span> : null}
        </div>
        <div className="sb-mid">{progress}</div>
        <div className="sb-end">
          {phone ? null : (
            <>
              <LangSwitch />
              <ModeToggle />
            </>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger ref={more} className="ibtn sb-more" aria-label={t('student.shell.more')}>
              <Ellipsis className="ico" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="sb-menu">
              {lesson && tight ? <DropdownMenuLabel className="sb-menu-lesson">{lesson}</DropdownMenuLabel> : null}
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
              <DropdownMenuItem aria-label={teacherLabel} onSelect={() => window.open('/t/lessons', '_blank', 'noopener')}>
                <ExternalLink aria-hidden="true" />
                {t('common.openTeacherView')}
              </DropdownMenuItem>
              {phone ? <Preferences /> : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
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
