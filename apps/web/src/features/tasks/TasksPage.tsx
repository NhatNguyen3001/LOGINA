import type { Slot } from '@logina/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { waitForSlot } from '@/components/logina/AiBusyNote';
import { ErrorNote } from '@/components/logina/ErrorNote';
import { LoadFailed } from '@/components/logina/LoadFailed';
import { LoadingSkeleton } from '@/components/logina/LoadingSkeleton';
import { Note } from '@/components/logina/Note';
import { Stepper } from '@/components/logina/Stepper';
import { buttonVariants } from '@/components/ui/button';
import { cardVariants } from '@/components/ui/card';
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { errorKey } from '@/i18n';
import { getApproval, getLesson, getTasks } from '@/lib/api';
import { qk } from '@/lib/query';
import { useSecondsSince } from '@/lib/use-seconds-since';
import { AssignBar } from './AssignBar';
import { rowState } from './row-state';
import { TaskRow } from './TaskRow';
import { useApproveTasks } from './use-approve';
import { useRunningJob } from './use-running-job';

const POLL_MS = 2500;

export function TasksPage() {
  const { t } = useTranslation();
  const { id } = useParams({ strict: false }) as { id: string };
  const lesson = useQuery({ queryKey: qk.lesson(id), queryFn: () => getLesson(id) });
  const { job, running, failure } = useRunningJob(id, lesson.data?.activeJobId);
  const seconds = useSecondsSince(running ? job?.startedAt : undefined);
  const tasks = useQuery({ queryKey: qk.tasks(id), queryFn: () => getTasks(id), refetchInterval: running ? POLL_MS : false });
  const approval = useQuery({
    queryKey: qk.approval(id),
    queryFn: () => getApproval(id),
    /** A translation being retried or rechecked finishes on the server, with no job on the lesson to follow. */
    refetchInterval: (query) => (running || query.state.data?.tasks.some((task) => task.translation?.status === 'WORKING' && !task.translation.stuck) ? POLL_MS : false),
  });
  const approve = useApproveTasks(id);

  const uploaded = lesson.data?.aiMode === 'LIVE';
  const rows = (tasks.data?.slots ?? []).map((row) => {
    const task = approval.data?.tasks.find((item) => item.slot === row.slot);
    return { row, task, state: rowState(row, task, { running, uploaded }) };
  });
  const approved = rows.filter(({ state }) => state === 'approved').length;
  const clean = rows.flatMap(({ task, state }) => (state === 'ready' && task ? [task] : []));
  const approvingSlots: Slot[] = approve.isPending ? approve.variables.map((task) => task.slot) : [];
  const broken = lesson.error ?? tasks.error ?? approval.error;
  const loaded = Boolean(lesson.data && tasks.data && approval.data);

  return (
    <>
      <nav className="crumbs">
        <Link to="/t/lessons">{t('common.lessonSets')}</Link>
        <span>/</span>
        <span>{t('common.tasksTitle')}</span>
      </nav>
      <Stepper current={2} />
      <div className="stack">
        <div className="row">
          <h1 className="h1">{t('teacher.tasks.title')}</h1>
          <span className="sp" />
          {loaded ? <span className="s13 sec num" role="status">{t('teacher.tasks.approved', { count: approved, total: rows.length })}</span> : null}
          {clean.length > 0 ? (
            <button type="button" className={buttonVariants({ variant: 'secondary' })} aria-busy={approvingSlots.length > 1} disabled={approve.isPending} onClick={() => approve.mutate(clean)}>{t('teacher.tasks.approveClean', { count: clean.length })}</button>
          ) : null}
        </div>
        <p className="lede">{t('teacher.tasks.lede')}</p>
      </div>
      {running && uploaded ? (
        <Note kind="info">
          <span>{t('teacher.t06.wait')}</span>
          {seconds === null ? null : <span className="block num">{t('teacher.t06.elapsed', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })}</span>}
        </Note>
      ) : null}
      {failure !== null && !running ? <Note kind="err">{t(errorKey(failure))}</Note> : null}
      {approve.isError ? <ErrorNote error={approve.error} /> : null}
      {!loaded ? broken ? (
        <LoadFailed
          error={broken}
          onRetry={() => {
            for (const query of [lesson, tasks, approval]) if (query.isError) void query.refetch();
          }}
        />
      ) : <LoadingSkeleton /> : null}
      {loaded ? (
        <div className={cardVariants({ tone: 'flush' })}>
          <Table className="stack-sm task-table">
            <TableHeader>
              <TableRow>
                <TableHead>{t('student.result.task')}</TableHead>
                <TableHead>{t('teacher.tasks.found')}</TableHead>
                <TableHead><span className="vh">{t('teacher.tasks.actions')}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ row, task, state }) => (
                <TaskRow
                  key={row.slot}
                  lessonId={id}
                  lessonVersion={lesson.data!.version}
                  row={row}
                  task={task}
                  state={state}
                  running={running}
                  uploaded={uploaded}
                  wait={running ? waitForSlot(job?.waits, row.slot) : undefined}
                  approving={approvingSlots.includes(row.slot)}
                  busy={approve.isPending}
                  onApprove={() => approve.mutate([task!])}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
      {loaded ? <AssignBar lesson={lesson.data!} allApproved={rows.length > 0 && approved === rows.length} /> : null}
    </>
  );
}
