import type { Slot } from '@logina/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { LoadingSkeleton } from '@/components/logina/LoadingSkeleton';
import { Note } from '@/components/logina/Note';
import { StudentProgress } from '@/components/logina/StudentProgress';
import { StudentShell } from '@/components/logina/StudentShell';
import { useSessionLocale } from '@/lib/use-session-locale';
import { getFeedback, getMyAssignments, newKey, restartAttempt } from '@/lib/api';
import { qk, queryClient } from '@/lib/query';
import { useLessonTitle } from './use-lesson-title';
import { LessonBox } from './material/LessonBox';
import { OutcomeLabel } from '@/components/logina/OutcomeLabel';
import { outcomeClass, outcomeLabelKey, reasonText } from '@/lib/outcome';
import { cardVariants } from '@/components/ui/card';
import { buttonVariants } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { errorText } from '@/lib/errors';
import { cn } from '@/lib/utils';

const SLOTS: Slot[] = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'];

function useFeedback(attemptId: string) {
  return useQuery({ queryKey: qk.feedback(attemptId), queryFn: () => getFeedback(attemptId) });
}

export function ResultSet() {
  const { t } = useTranslation();
  const { id } = useParams({ strict: false }) as { id: string };
  useSessionLocale();
  const feedback = useFeedback(id);
  const assignments = useQuery({ queryKey: qk.myAssignments(), queryFn: getMyAssignments });
  const current = assignments.data?.assignments.find((a) => a.attemptId === id && a.status === 'COMPLETE');
  const navigate = useNavigate();
  const restart = useMutation({
    mutationFn: (assignmentId: string) => restartAttempt(assignmentId, newKey()),
    onSuccess: async (_, assignmentId) => {
      queryClient.clear();
      await navigate({ to: '/s/assignments/$id', params: { id: assignmentId } });
    },
  });
  const rows = feedback.data ?? [];
  const lesson = useLessonTitle(id);
  const submitted = rows.map((row) => row.slot);
  const byslot = new Map(rows.map((row) => [row.slot, row]));
  const rightAtEnd = rows.filter((row) => row.outcome === 'RIGHT_RIGHT' || row.outcome === 'WRONG_RIGHT').length;
  const fixed = rows.filter((row) => row.outcome === 'WRONG_RIGHT').length;
  const barLabel = SLOTS.map((slot) => {
    const item = byslot.get(slot);
    return item ? t('student.result.barTask', { slot, outcome: t(outcomeLabelKey(item.outcome)) }) : t('student.result.barNone', { slot });
  }).join('; ');

  return (
    <StudentShell title={t('student.result.title')} lesson={lesson} progress={<StudentProgress slots={SLOTS.map((slot) => ({ slot, state: submitted.includes(slot) ? 'done' : 'todo' }))} />}>
      {feedback.isPending ? <LoadingSkeleton /> : null}
      {feedback.isError ? <Note kind="info">{t(errorText(feedback.error))}</Note> : null}
      {feedback.data ? (
        <>
          <div className="sr-sum">
            <span className="sr-big">{t('student.result.ofTotal', { n: rightAtEnd, total: SLOTS.length })}</span>
            <span>
              <b>{t('student.result.rightAtEnd')}</b>
              {fixed > 0 ? <span className="sr-lbl"> {t('student.result.fixed', { count: fixed })}</span> : null}
            </span>
            <span className="sr-bar" role="img" aria-label={barLabel}>
              {SLOTS.map((slot) => {
                const item = byslot.get(slot);
                return <span key={slot} className={item ? outcomeClass[item.outcome] : 'sr-none'} />;
              })}
            </span>
          </div>
          <div className={cardVariants({ tone: 'flush' })}>
            <Table className="results-table">
              <TableHeader>
                <TableRow>
                  <TableHead className="whitespace-nowrap">{t('student.result.task')}</TableHead>
                  <TableHead>{t('student.result.whatHappened')}</TableHead>
                  <TableHead className="max-sm:hidden">{t('student.result.howSure')}</TableHead>
                  <TableHead><span className="sr-only">{t('student.result.seeWhy')}</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.slot}>
                    <TableCell className="b">{row.slot}</TableCell>
                    <TableCell><OutcomeLabel outcome={row.outcome} /></TableCell>
                    <TableCell className="num max-sm:hidden">{`${row.confidenceBefore} → ${row.confidenceAfter}`}</TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <Link to="/s/attempts/$id/results/$slot" params={{ id, slot: row.slot }} className="lnk">
                        {t('student.result.seeWhy')}{' '}
                        <span className="sr-only">{`${row.slot}, ${t(outcomeLabelKey(row.outcome))}`}</span>
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {current ? (
            <button type="button" className={cn(buttonVariants({ variant: 'secondary' }), 'self-start')} aria-busy={restart.isPending} disabled={restart.isPending} onClick={() => restart.mutate(current.assignmentId)}>
              {t('student.result.newRun')}
            </button>
          ) : null}
          <p className="small muted">{t('student.result.disclaimer')}</p>
        </>
      ) : null}
    </StudentShell>
  );
}

/** One line of the Why card: a mark, a plain lead sentence, then the reason. The words carry the meaning; the mark is extra. */
function WhyLine({ right, lead, reason }: { right: boolean; lead: string; reason: string }) {
  return (
    <>
      <span className={`sr-mk ${right ? 'yes' : 'no'}`} aria-hidden="true">{right ? '✓' : '✕'}</span>
      <span className="s13">
        <b>{lead}</b> {reason}
      </span>
    </>
  );
}

export function ResultDetail() {
  const { t } = useTranslation();
  const { id, slot } = useParams({ strict: false }) as { id: string; slot: Slot };
  useSessionLocale();
  const feedback = useFeedback(id);
  const row = feedback.data?.find((r) => r.slot === slot);
  const lesson = useLessonTitle(id);
  const sameReason = row ? row.initialVerdict.reasonKey === row.finalVerdict.reasonKey && JSON.stringify(row.initialVerdict.reasonParams ?? {}) === JSON.stringify(row.finalVerdict.reasonParams ?? {}) : false;

  return (
    <StudentShell current={t(`student.progress.${slot}`)} lesson={lesson} progress={<StudentProgress slots={SLOTS.map((item) => ({ slot: item, state: item === slot ? 'on' : 'done' }))} />}>
      <Link to="/s/attempts/$id/results" params={{ id }} className="lnk">{t('student.result.back')}</Link>
      {feedback.isPending ? <LoadingSkeleton /> : null}
      {feedback.isError ? <Note kind="info">{t(errorText(feedback.error))}</Note> : null}
      {feedback.data && !row ? <Note kind="info">{t('errors.NOT_FOUND')}</Note> : null}
      {row ? (
        <>
          <div className="row">
            <h1 className="h1">{t(`student.progress.${slot}`)}</h1>
            <OutcomeLabel outcome={row.outcome} />
          </div>
          <div className="journey">
            <div className={cardVariants({ tone: 'tight' })}>
              <span className="small b muted">{t('student.result.first')}</span>
              <span className="m">{row.initial.label}</span>
              <span className="s13 sec">{row.initial.text}</span>
              <span className="s13 sec num">{t('student.result.confidenceValue', { value: row.confidenceBefore })}</span>
            </div>
            <div className="arrow" aria-hidden="true">→</div>
            <div className={cardVariants({ tone: 'tight' })}>
              <span className="small b text-accent-ink">{t('student.result.think')}</span>
              <span className="s13">{row.challengeMessage}</span>
            </div>
            <div className="arrow" aria-hidden="true">→</div>
            <div className={cardVariants({ tone: 'tight' })}>
              <span className="small b muted">{t('student.result.final')}</span>
              <span className="m">{row.final.label}</span>
              <span className="s13 sec">{row.final.text}</span>
              <span className="s13 sec num">{t('student.result.confidenceValue', { value: row.confidenceAfter })}</span>
            </div>
          </div>
          <div className={cardVariants()}>
            <h2 className="s15 b">{t('student.result.why')}</h2>
            <div className="sr-why">
              {sameReason ? (
                <WhyLine right={row.finalVerdict.right} lead={t(row.finalVerdict.right ? 'student.result.bothRight' : 'student.result.bothWrong')} reason={reasonText(t, row.finalVerdict)} />
              ) : (
                <>
                  <WhyLine right={row.initialVerdict.right} lead={t(row.initialVerdict.right ? 'student.result.firstRight' : 'student.result.firstWrong')} reason={reasonText(t, row.initialVerdict)} />
                  <WhyLine right={row.finalVerdict.right} lead={t(row.finalVerdict.right ? 'student.result.finalRight' : 'student.result.finalWrong')} reason={reasonText(t, row.finalVerdict)} />
                </>
              )}
            </div>
          </div>
          <LessonBox slot={row.slot} body={row.taskBody} readOnly />
          {row.explanations.length > 0 ? (
            <div className={cardVariants()}>
              <h2 className="s15 b">{t('student.result.more')}</h2>
              <div className="stack">
                {row.explanations.map(({ optionId, relationLabel, text }) => (
                  <div key={optionId} className="row top">
                    <span className="rel none">{relationLabel}</span>
                    <span className="grow s13">{text}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          <p className="small muted">{t('student.result.disclaimerShort')}</p>
        </>
      ) : null}
    </StudentShell>
  );
}
