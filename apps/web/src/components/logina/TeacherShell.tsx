import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ExternalLink, Layers } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BusyNote } from './BusyNote';
import { DemoMenu } from './DemoMenu';
import { LegalFooter } from './LegalFooter';
import { TeacherTracker, type Step } from './TeacherTracker';
import { TopBar } from './TopBar';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { getLesson, getMyAssignments } from '@/lib/api';
import { qk } from '@/lib/query';
import { useSessionLocale } from '@/lib/use-session-locale';

async function studentTarget(lessonId?: string): Promise<string> {
  const lesson = lessonId ? await getLesson(lessonId) : null;
  const assignmentId = lesson?.latestAssignmentId ?? (await getMyAssignments()).assignments[0]?.assignmentId;
  return assignmentId ? `/s/assignments/${assignmentId}` : '/s/assignments';
}

interface TeacherShellProps {
  lessonId?: string;
  assignmentId?: string;
  /** Set on pages that belong to one of the three steps of a lesson set. */
  step?: Step | undefined;
  children: ReactNode;
}

/** The same top bar as the student side, with the three steps where the student has the five tasks. */
export function TeacherShell({ lessonId, assignmentId, step, children }: TeacherShellProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  useSessionLocale();
  const lesson = useQuery({ queryKey: qk.lesson(lessonId ?? ''), queryFn: () => getLesson(lessonId!), enabled: Boolean(lessonId) });

  return (
    <div className="sb-app">
      <TopBar
        lesson={lesson.data?.title}
        progress={step === undefined ? null : <TeacherTracker current={step} />}
        action={<DemoMenu {...(assignmentId ? { assignmentId } : {})} />}
        menu={(
          <>
            <DropdownMenuItem onSelect={() => void navigate({ to: '/t/lessons' })}>
              <Layers aria-hidden="true" />
              {t('common.lessonSets')}
            </DropdownMenuItem>
            {/* One session reaches both sides, so a second tab is enough. */}
            <DropdownMenuItem aria-label={t('common.openStudentViewFull')} onSelect={() => void studentTarget(lessonId).then((to) => window.open(to, '_blank', 'noopener'))}>
              <ExternalLink aria-hidden="true" />
              {t('common.openStudentView')}
            </DropdownMenuItem>
          </>
        )}
      />
      <main className="main">{children}</main>
      <LegalFooter />
      <BusyNote side="teacher" />
    </div>
  );
}
