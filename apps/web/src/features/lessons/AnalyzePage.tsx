import type { JobDTO } from '@logina/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Fold } from '@/components/logina/Fold';
import { AiBusyNote } from '@/components/logina/AiBusyNote';
import { ThoughtsBox } from '@/components/logina/ThoughtsBox';
import { LoadingSkeleton } from '@/components/logina/LoadingSkeleton';
import { Note } from '@/components/logina/Note';
import { Stepper } from '@/components/logina/Stepper';
import { errorKey } from '@/i18n';
import { answerJob, cancelJob, getLesson, getSourceReview, newKey, startAnalyze } from '@/lib/api';
import { qk, useJobPolling } from '@/lib/query';
import { RestartAnalysis } from './RestartAnalysis';
import { stagePath } from './stage-path';
import { useSecondsSince } from '@/lib/use-seconds-since';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { cardVariants } from '@/components/ui/card';
import { buttonVariants } from '@/components/ui/button';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';

const FAILED: JobDTO['status'][] = ['FAILED', 'TIMED_OUT'];

type Thought = NonNullable<JobDTO['trace']>[number];

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** The model's own words, so they stay in English on a Vietnamese screen. */
function Thoughts({ thoughts }: { thoughts: Thought[] }) {
  return (
    <ol className="thoughts" lang="en">
      {thoughts.map(({ step, at, title, text }) => (
        <li key={`${step}-${at}-${title}`}>
          <time className="num">{clock(at)}</time>
          <div>
            {title ? <b>{title}</b> : null}
            {text}
          </div>
        </li>
      ))}
    </ol>
  );
}

function StepThoughts({ step }: { step: JobDTO['steps'][number] & { thoughts: Thought[] } }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState('thoughts');
  if (step.thoughts.length === 0) return null;
  const label = t('teacher.t02.thoughtsLabel', { step: t(`teacher.job.${step.label}`, { defaultValue: step.label }) });
  const box = (follow: boolean) => (
    <ThoughtsBox label={label} follow={follow} count={step.thoughts.length}>
      <Thoughts thoughts={step.thoughts} />
    </ThoughtsBox>
  );
  if (step.status !== 'DONE') return box(true);
  return (
    <Accordion type="single" collapsible value={open} onValueChange={setOpen} className="thoughts-fold">
      <AccordionItem value="thoughts" className="border-0 bg-transparent">
        <AccordionTrigger className="min-h-0 flex-none justify-start gap-1.5 px-0 py-1 text-sm text-accent-ink hover:bg-transparent hover:underline">{t(open ? 'teacher.t02.hideThoughts' : 'teacher.t02.showThoughts', { count: step.thoughts.length })}</AccordionTrigger>
        <AccordionContent className="px-0 pb-0">{box(false)}</AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

/** Once the reading is done, every note sits in one fold that starts closed. The box measures itself, so it waits until it shows. */
function AllThoughts({ thoughts }: { thoughts: Thought[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Fold look="line" title={t(open ? 'teacher.t02.allHide' : 'teacher.t02.allShow', { count: thoughts.length })} open={open} onOpenChange={setOpen}>
      {open ? (
        <ThoughtsBox label={t('teacher.t02.allThoughts')} follow={false} count={thoughts.length}>
          <Thoughts thoughts={thoughts} />
        </ThoughtsBox>
      ) : null}
    </Fold>
  );
}

function StepIcon({ status }: { status: JobDTO['steps'][number]['status'] }) {
  const { t } = useTranslation();
  if (status === 'DONE') return <span className="ok">{'✓'}</span>;
  if (status === 'RUNNING') return <span className="wait"><span className="spin" role="img" aria-label={t('teacher.t02.running')} /></span>;
  return <span className="wait">{'○'}</span>;
}

export function AnalyzePage() {
  const { t } = useTranslation();
  const { id } = useParams({ strict: false }) as { id: string };
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const lesson = useQuery({ queryKey: qk.lesson(id), queryFn: () => getLesson(id) });
  /** The job stays on screen after it ends, even once the lesson no longer points at it. */
  const [jobId, setJobId] = useState<string | undefined>();
  const activeJobId = lesson.data?.activeJobId;
  useEffect(() => {
    if (activeJobId) setJobId(activeJobId);
  }, [activeJobId]);
  const job = useJobPolling(activeJobId ?? jobId);
  const status = job.data?.status;
  const finished = status === 'DONE';
  const seconds = useSecondsSince(finished ? undefined : job.data?.startedAt);
  const waitOf = (label: string) => job.data?.waits?.find((wait) => wait.step === label);

  /** The teacher reads the result first, then moves on when ready. */
  const review = useQuery({ queryKey: qk.sourceReview(id), queryFn: () => getSourceReview(id), enabled: finished });
  const undecided = review.data?.issues.filter((issue) => issue.state === 'UNRESOLVED').length;
  const goOn = async () => {
    await queryClient.invalidateQueries({ queryKey: qk.lesson(id) });
    await navigate({ to: '/t/lessons/$id/check', params: { id } });
  };

  const stop = useMutation({
    mutationFn: () => cancelJob(job.data!.id, newKey()),
    onSuccess: () => navigate({ to: '/t/lessons/new' }),
  });

  const answer = useMutation({
    mutationFn: (choice: 'USE_DETECTED' | 'KEEP_CHOSEN') => answerJob(job.data!.id, { choice }, newKey()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.job(job.data!.id) }),
  });

  const retry = useMutation({
    mutationFn: () => startAnalyze(id, newKey()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.lesson(id) }),
  });

  if (lesson.data?.stage === 'CREATE' && !lesson.data.activeJobId && !jobId) return <RestartAnalysis lessonId={id} />;
  if (lesson.data && !lesson.data.activeJobId && !jobId) return <Navigate to={stagePath(lesson.data)} replace />;

  const steps = job.data?.steps ?? [];
  const done = steps.filter((s) => s.status === 'DONE').length;
  const percent = steps.length ? Math.round((done / steps.length) * 100) : 0;
  const question = job.data?.question;
  const unreadable = lesson.isError || job.isError;
  const trace = job.data?.trace ?? [];
  const finishedLede = undecided === undefined ? null : undecided > 0 ? t('teacher.t02.foundPoints', { count: undecided }) : t('teacher.t02.foundNone');

  return (
    <>
      <nav className="crumbs">
        <Link to="/t/lessons">{t('common.lessonSets')}</Link>
        <span>/</span>
        <span>{t('teacher.t02.crumb')}</span>
      </nav>
      <Stepper current={1} />
      <div className="stack">
        <h1 className="h1">{t(finished ? 'teacher.t02.finished' : 'teacher.t02.title')}</h1>
        <p className="lede">{finished ? finishedLede : t('teacher.t02.lede')}</p>
      </div>
      {question ? (
        <div className={cardVariants({ edge: 'accent' })}>
          <div className="row">
            <Badge kind="info">{t('teacher.t02.needChoice')}</Badge>
            <span className="sp" />
            <span className="s13 muted">{t('teacher.t02.paused')}</span>
          </div>
          <p className="s15 b">{t('teacher.t02.language.question', { detected: t(`common.lang.${question.detected}`) })}</p>
          <div className="row">
            <button type="button" className={buttonVariants({ size: 'sm' })} onClick={() => answer.mutate('USE_DETECTED')}>{t('teacher.t02.language.useDetected', { lang: t(`common.lang.${question.detected}`) })}</button>
            <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} onClick={() => answer.mutate('KEEP_CHOSEN')}>{t('teacher.t02.language.keepChosen', { lang: t(`common.lang.${question.chosen}`) })}</button>
          </div>
        </div>
      ) : null}
      {status && FAILED.includes(status) ? (
        <Note kind="err">
          <p className="b">{t('teacher.t02.failed')}</p>
          <p>{t(errorKey(job.data?.errorCode ?? ''))}</p>
          <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} onClick={() => retry.mutate()}>{t('common.retry')}</button>
        </Note>
      ) : null}
      {unreadable ? <Note kind="err">{t('errors.generic')}</Note> : null}
      {!job.data && !unreadable ? <LoadingSkeleton /> : null}
      {job.data ? <div className={cardVariants()}>
        <div className="row">
          <h2 className="s15 b">{t(finished ? 'teacher.t02.did' : 'teacher.t02.progress')}</h2>
          <span className="sp" />
          <span className="s13 sec num">{t('teacher.t02.steps', { done, total: steps.length })}</span>
        </div>
        <Progress value={percent} aria-label={t('teacher.t02.progress')} />
        <div className="stack">
          {steps.map((step) => (
            <div key={step.label} className="row top">
              <StepIcon status={step.status} />
              <div className="grow stack step-body">
                <span className="m">{t(`teacher.job.${step.label}`, { defaultValue: step.label })}</span>
                {waitOf(step.label) ? <AiBusyNote wait={waitOf(step.label)!} /> : null}
                {finished ? null : <StepThoughts step={{ ...step, thoughts: trace.filter((thought) => thought.step === step.label) }} />}
              </div>
            </div>
          ))}
        </div>
        {finished && trace.length > 0 ? <AllThoughts thoughts={trace} /> : null}
        {finished ? null : <div className="row">
          <span className="s13 sec grow">
            {t('teacher.t02.timing')}
            {seconds === null ? null : <span className="block num">{t('teacher.t06.elapsed', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })}</span>}
          </span>
          <button type="button" className={buttonVariants({ variant: 'secondary' })} aria-busy={stop.isPending} disabled={stop.isPending} onClick={() => stop.mutate()}>{t('teacher.t02.stop')}</button>
        </div>}
      </div> : null}
      {finished ? (
        <div className="row">
          <span className="sp" />
          <button type="button" className={buttonVariants()} onClick={() => void goOn()}>{t('teacher.t02.continue')}</button>
        </div>
      ) : null}
    </>
  );
}
