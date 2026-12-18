import { TaskName } from '@/components/logina/TaskName';
import type { ClassTrackingDTO, Outcome } from '@logina/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BackLink } from '@/components/logina/BackLink';
import { asStudentSees, promptName } from '@/lib/prompt-name';
import { LoadingSkeleton } from '@/components/logina/LoadingSkeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getMyAssignments, getTracking } from '@/lib/api';
import { OUTCOMES, reasonText } from '@/lib/outcome';
import { qk } from '@/lib/query';
import { Badge } from '@/components/ui/badge';
import { ProgressBar } from '@/components/tremor/ProgressBar';
import { MistakeGroups } from './MistakeGroups';
import { OutcomeCards } from './OutcomeCards';
import { OutcomeGrid, type Highlight } from './OutcomeGrid';

type TaskRow = ClassTrackingDTO['perTask'][number];
type TabId = 'overview' | 'mistakes' | 'prompts';

const TABS: TabId[] = ['overview', 'mistakes', 'prompts'];

function ChartCard({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="dash-card">
      <div className="dash-head">
        <h2 className="b">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function PromptRow({ tag, message: raw, count, revised }: { tag: ReactNode; message: string; count: number; revised: number }) {
  const { t } = useTranslation();
  return (
    <div className="prompt-row">
      <Badge kind="info" className="num">{tag}</Badge>
      <span className="s13">{asStudentSees(raw)}</span>
      <ProgressBar value={revised} max={count} variant="accent" aria-hidden="true" className="prompt-bar" />
      <span className="dash-num num">{t('teacher.t14.revisedOf', { revised, count })}</span>
    </div>
  );
}

/** "Followed by", not "caused": a teacher sees what happened after a prompt, never why. */
function Prompts({ rows }: { rows: TaskRow[] }) {
  const { t } = useTranslation();
  if (rows.every((row) => row.deliveredChallenges.length === 0)) return <p className="dash-empty">{t('teacher.t14.noPrompts')}</p>;
  return (
    <>
      <p className="s13 sec">{t('teacher.t14.promptsNote')}</p>
      <div className="prompt-list">
        {rows.map(({ slot, deliveredChallenges }) => (
          <ChartCard key={slot} title={<TaskName slot={slot} />}>
            {deliveredChallenges.length === 0 ? <span className="s13 muted">{t('teacher.t14.noPrompts')}</span> : null}
            {deliveredChallenges.map(({ label, message, count, revised }) => (
              <PromptRow key={label} tag={promptName(label, t)} message={message} count={count} revised={revised} />
            ))}
          </ChartCard>
        ))}
      </div>
    </>
  );
}

/** The largest mistake group in one line. Pointing at or focusing it lights its squares; pressing it opens the Common mistakes tab. */
function TopMistake({ data, onOpen, onPreview }: { data: ClassTrackingDTO; onOpen: () => void; onPreview: (highlight: Highlight) => void }) {
  const { t } = useTranslation();
  const top = data.mistakes[0];
  if (!top) return null;
  const reason = reasonText(t, { right: false, ...top });
  return (
    <button
      type="button"
      className="cr-teaser"
      onClick={() => {
        onPreview(null);
        onOpen();
      }}
      onMouseEnter={() => onPreview(top)}
      onMouseLeave={() => onPreview(null)}
      onFocus={() => onPreview(top)}
      onBlur={() => onPreview(null)}
    >
      <Badge kind="review">{t('teacher.t14.topMistakeTag')}</Badge>
      <span className="m">{t('teacher.t14.topMistake', { slot: top.slot, reason, count: top.attemptIds.length })}</span>
      <span className="lnk">{t('teacher.t14.seeMistakes', { count: data.mistakes.length })}</span>
    </button>
  );
}

export function TrackingPage() {
  const { t } = useTranslation();
  const { id } = useParams({ strict: false }) as { id: string };
  const [tab, setTab] = useState<TabId>('overview');
  /** A pressed outcome card stays; pointing at or focusing a card shows its highlight only while it lasts. */
  const [pinned, setPinned] = useState<Outcome | null>(null);
  const [preview, setPreview] = useState<Highlight>(null);
  const [onlyFollowUp, setOnlyFollowUp] = useState(false);
  const tracking = useQuery({ queryKey: qk.tracking(id), queryFn: () => getTracking(id) });
  const assignments = useQuery({ queryKey: qk.myAssignments(), queryFn: getMyAssignments });
  if (!tracking.data) return tracking.isError ? <p className="muted">{t('errors.NOT_FOUND')}</p> : <LoadingSkeleton />;

  const data = tracking.data;
  const { counts, outcomeTotals, mistakes, participants, perTask } = data;
  const lesson = assignments.data?.assignments.find((item) => item.assignmentId === id)?.lessonTitle;
  const total = OUTCOMES.reduce((sum, outcome) => sum + outcomeTotals[outcome], 0);
  const anyFollowUp = participants.some((p) => p.needsFollowUp);
  /** The grid draws its dashed line only between follow-up students and others shown below them. */
  const dashedLine = anyFollowUp && !onlyFollowUp && participants.some((p) => !p.needsFollowUp);
  const followUpNote = anyFollowUp ? t(dashedLine ? 'teacher.t14.followUpNote' : 'teacher.t14.followUpNoteNoLine') : null;

  return (
    <>
      <nav className="crumbs">
        <Link to="/t/lessons">{t('common.lessonSets')}</Link>
        <span>/</span>
        <span>{t('teacher.t14.title')}</span>
      </nav>
      <BackLink to="/t/lessons" label={t('teacher.t14.backToLessons')} />
      <div className="track-head">
        <h1 className="h1">{t('teacher.t14.title')}</h1>
        {lesson ? <p className="s15 m">{lesson}</p> : null}
        {counts.started > 0 ? (
          <p className="s13 muted">
            <span>{t('teacher.t14.counts', { started: counts.started, finished: counts.complete })}</span>
            {total > 0 ? (
              <>
                {' '}
                <span>{t('teacher.t14.rightSummary', { right: outcomeTotals.RIGHT_RIGHT + outcomeTotals.WRONG_RIGHT, total, before: outcomeTotals.RIGHT_RIGHT + outcomeTotals.RIGHT_WRONG })}</span>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
      <Tabs value={tab} onValueChange={(value) => setTab(value as TabId)} className="contents">
        <TabsList className="track-tabs" aria-label={t('teacher.t14.title')}>
          {TABS.map((name) => (
            <TabsTrigger key={name} value={name}>
              {t(`teacher.t14.tab.${name}`)}
              {name === 'mistakes' ? <span className="tab-count num">{mistakes.length}</span> : null}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="overview" className="track-panel">
          {participants.length === 0 ? (
            <p className="dash-empty">{t('teacher.t14.empty')}</p>
          ) : (
            <>
              <OutcomeCards totals={outcomeTotals} highlight={pinned} onHighlight={setPinned} onPreview={setPreview} />
              <TopMistake data={data} onOpen={() => setTab('mistakes')} onPreview={setPreview} />
              <section className="dash-card cr-grid-card">
                <div className="dash-head">
                  <h2>{t('teacher.t14.gridTitle')}</h2>
                  <label className="cr-switch">
                    <input type="checkbox" role="switch" checked={onlyFollowUp} onChange={(event) => setOnlyFollowUp(event.target.checked)} />
                    {t('teacher.t14.onlyFollowUp')}
                  </label>
                </div>
                <p className="s13 muted">{t('teacher.t14.gridHint')}</p>
                <OutcomeGrid data={data} highlight={preview ?? pinned} onlyFollowUp={onlyFollowUp} />
              </section>
              <p className="small muted">
                {[followUpNote, t('teacher.t14.rightNote'), t('teacher.t14.disclaimer')].filter(Boolean).join(' ')}
              </p>
            </>
          )}
        </TabsContent>
        <TabsContent value="mistakes" className="track-panel"><MistakeGroups data={data} /></TabsContent>
        <TabsContent value="prompts" className="track-panel"><Prompts rows={perTask} /></TabsContent>
      </Tabs>
    </>
  );
}
