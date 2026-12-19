import type { LessonDTO, ResolveIssueReq, SourceReviewDTO } from '@logina/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorNote } from '@/components/logina/ErrorNote';
import { Fold } from '@/components/logina/Fold';
import { LoadFailed } from '@/components/logina/LoadFailed';
import { LoadingSkeleton } from '@/components/logina/LoadingSkeleton';
import { Note } from '@/components/logina/Note';
import { StatusTag } from '@/components/logina/StatusTag';
import { Stepper } from '@/components/logina/Stepper';
import { Tick } from '@/components/logina/Tick';
import { alertVariants } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { cardVariants } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RestartAnalysis } from '@/features/lessons/RestartAnalysis';
import { ApiError, approveSource, getLesson, getMaterialViewUrl, getSourceReview, newKey, resolveIssue } from '@/lib/api';
import { qk } from '@/lib/query';
import { readableSourceRefs } from '@/lib/source-refs';
import { cn } from '@/lib/utils';
import { PointCard, type Issue, type Resolution } from './PointCard';

const APPROVED_STAGES: LessonDTO['stage'][] = ['GENERATE_PREVIEW', 'APPROVE_ASSIGN', 'ASSIGNED'];

/** The teacher's own text with each flagged passage marked. Pointing at a point brings its passage into view. */
function Material({ material, issues, litPoint }: { material: SourceReviewDTO['material']; issues: Issue[]; litPoint: number | null }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const lit = box.current?.querySelector<HTMLElement>('.lit');
    const view = box.current;
    if (!lit || !view || view.scrollHeight <= view.clientHeight) return;
    const top = lit.offsetTop - view.offsetTop;
    if (top < view.scrollTop || top + lit.offsetHeight > view.scrollTop + view.clientHeight) view.scrollTo({ top: Math.max(0, top - 16) });
  }, [litPoint]);

  return (
    <div className={cn(cardVariants(), 'sticky')}>
      <div className="row">
        <h2 className="s15 b">{t('teacher.check.material')}</h2>
        <span className="sp" />
        <Badge kind="neutral">{material.fileName}</Badge>
      </div>
      <div ref={box} className="material-text" role="region" aria-label={t('teacher.check.material')} tabIndex={0}>
        {material.paragraphs.map((paragraph) => {
          const points = issues.filter((issue) => issue.spans.some((span) => span.paragraphId === paragraph.id));
          if (points.length === 0) return <p key={paragraph.id} className="s13">{paragraph.text}</p>;
          const open = points.filter((point) => point.state === 'UNRESOLVED');
          const kind = open.some((point) => point.severity === 'BLOCKER') ? 'err' : 'warn';
          return (
            <p key={paragraph.id} data-testid={`paragraph-${paragraph.id}`} className={cn(open.length > 0 ? alertVariants({ kind }) : 'src-done', 'src-pt block', points.some((point) => point.pointNumber === litPoint) && 'lit')}>
              <b>{points.map((point) => t('teacher.check.pointLead', { n: point.pointNumber })).join(' ')}</b> {paragraph.text}
            </p>
          );
        })}
      </div>
    </div>
  );
}

function Facts({ review, open, onOpenChange }: { review: SourceReviewDTO; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const facts = review.summaryClaims.filter((claim) => claim.status !== 'EXCLUDED');
  const lost = facts.filter((claim) => !claim.locator).length;
  return (
    <Fold
      title={t('teacher.check.facts', { count: facts.length })}
      hint={lost === 0 ? <StatusTag kind="pass">{t('teacher.check.allFound')}</StatusTag> : <StatusTag kind="block">{t('teacher.check.notFound', { count: lost })}</StatusTag>}
      open={open}
      onOpenChange={onOpenChange}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('teacher.check.fact')}</TableHead>
            <TableHead>{t('teacher.check.where')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {facts.map((claim) => (
            <TableRow key={claim.id}>
              <TableCell>
                <span className="m text-ink">{claim.wording}</span>
                {claim.status === 'CONTEXT_ONLY' || claim.status === 'INSUFFICIENT' ? <span className="sec"> {t(`teacher.check.factStatus.${claim.status}`)}</span> : null}
                {/* The words AI read from an uploaded file, so the teacher can hold them against the original. */}
                {review.readByAI && claim.evidenceSnippet ? <span className="block small sec">{claim.evidenceSnippet}</span> : null}
              </TableCell>
              <TableCell>{claim.locator ? <span className="src">{readableSourceRefs([claim.locator], t)}</span> : <span className="text-red">{t('teacher.check.noPlace')}</span>}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Fold>
  );
}

export function CheckPage() {
  const { t } = useTranslation();
  const { id } = useParams({ strict: false }) as { id: string };
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [litPoint, setLitPoint] = useState<number | null>(null);
  /** Null until the teacher opens or closes the facts; until then they open on their own once every point is decided. */
  const [factsOpen, setFactsOpen] = useState<boolean | null>(null);
  const approveButton = useRef<HTMLButtonElement>(null);
  const lesson = useQuery({ queryKey: qk.lesson(id), queryFn: () => getLesson(id) });
  const review = useQuery({ queryKey: qk.sourceReview(id), queryFn: () => getSourceReview(id) });

  const resolve = useMutation({
    mutationFn: ({ issueId, req }: { issueId: string; req: Resolution }) => resolveIssue(id, issueId, { ...req, baseVersion: review.data!.version } as ResolveIssueReq, newKey()),
    onSettled: async (_data, error, { issueId, req }) => {
      await queryClient.invalidateQueries({ queryKey: qk.sourceReview(id) });
      if (error) return;
      /** The button that was pressed is gone, so focus goes to what comes next instead of the top of the page. */
      requestAnimationFrame(() => {
        const next = document.querySelector<HTMLElement>(req.action === 'REOPEN' ? `#point-${issueId}` : '[data-open-point]') ?? approveButton.current;
        next?.focus({ preventScroll: true });
        next?.scrollIntoView?.({ block: 'nearest' });
      });
    },
  });

  const approve = useMutation({
    mutationFn: () => approveSource(id, review.data!.version, newKey()),
    onSuccess: async () => {
      /** The Tasks page reads the running job from this copy, so it has to be fresh when the page opens. */
      await queryClient.fetchQuery({ queryKey: qk.lesson(id), queryFn: () => getLesson(id) }).catch(() => undefined);
      await navigate({ to: '/t/lessons/$id/tasks', params: { id } });
    },
  });

  const original = useMutation({
    mutationFn: async () => {
      const { url } = await getMaterialViewUrl(id, review.data!.material.materialVersionId);
      window.open(url, '_blank', 'noopener');
    },
  });

  if (review.error instanceof ApiError && review.error.status === 404) return <RestartAnalysis lessonId={id} />;
  if (!review.data) return review.isError ? <LoadFailed error={review.error} onRetry={() => void review.refetch()} /> : <LoadingSkeleton />;
  const { issues, material, approveReady, readByAI, openGaps } = review.data;
  if (issues.length === 0 && material.paragraphs.length === 0) return <RestartAnalysis lessonId={id} />;

  const left = issues.filter((issue) => issue.state === 'UNRESOLVED').length;
  const decided = left === 0;
  const approved = Boolean(lesson.data && APPROVED_STAGES.includes(lesson.data.stage));
  const facts = review.data.summaryClaims.filter((claim) => claim.status !== 'EXCLUDED').length;
  const done = issues.length > 0 ? t('teacher.check.allDecided', { count: issues.length }) : '';

  return (
    <>
      <nav className="crumbs">
        <Link to="/t/lessons">{t('common.lessonSets')}</Link>
        <span>/</span>
        <span>{t('teacher.check.crumb')}</span>
      </nav>
      <Stepper current={1} />
      <div className="stack">
        <h1 className="h1">{t('teacher.check.title')}</h1>
        <p className="lede">{issues.length > 0 ? t('teacher.check.lede', { count: issues.length }) : t('teacher.check.ledeNone')}</p>
      </div>
      {readByAI ? (
        <Note kind="info">
          <p>{t('teacher.check.readByAi')}</p>
          <button type="button" className="lnk jump" disabled={original.isPending} onClick={() => original.mutate()}>{t('teacher.check.openOriginal')}</button>
        </Note>
      ) : null}
      {original.isError ? <ErrorNote error={original.error} /> : null}
      <div className={cn('cols', issues.length > 0 ? 'l400' : 'one')}>
        <Material material={material} issues={issues} litPoint={litPoint} />
        {issues.length > 0 ? (
          <div className="stack">
            {issues.map((issue) => (
              <PointCard
                key={`${issue.id}-${issue.state}`}
                issue={issue}
                bounds={openGaps.find((gap) => gap.issueId === issue.id)?.bounds}
                pending={resolve.isPending}
                readOnly={approved}
                onPoint={setLitPoint}
                onResolve={(req) => resolve.mutate({ issueId: issue.id, req })}
              />
            ))}
          </div>
        ) : null}
      </div>
      <Facts review={review.data} open={factsOpen ?? decided} onOpenChange={setFactsOpen} />
      {resolve.isError ? <ErrorNote error={resolve.error} /> : null}
      {approve.isError ? <ErrorNote error={approve.error} /> : null}
      <div className={cn(cardVariants({ tone: 'tight' }), 'dock')}>
        <div className="row">
          {approved ? (
            <p className="s15"><Tick />{t('teacher.check.approvedNote')}</p>
          ) : !decided ? (
            <p className="s15" role="status">{t('teacher.check.left', { count: left })}</p>
          ) : approveReady ? (
            <p className="s15" role="status"><Tick />{[done, t('teacher.check.lookThenApprove', { count: facts })].filter(Boolean).join(' ')}</p>
          ) : (
            <p className="s15" role="status">{t('teacher.check.cannotApprove')}</p>
          )}
          <span className="sp" />
          {approved ? (
            <Link to="/t/lessons/$id/tasks" params={{ id }} className={buttonVariants()}>{t('teacher.check.goTasks')}</Link>
          ) : (
            <button ref={approveButton} type="button" className={buttonVariants()} aria-busy={approve.isPending} disabled={!decided || !approveReady || approve.isPending} onClick={() => approve.mutate()}>{t('teacher.check.approve')}</button>
          )}
        </div>
      </div>
    </>
  );
}
