import type { Slot, TraceDTO } from '@logina/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BackLink } from '@/components/logina/BackLink';
import { Badge } from '@/components/ui/badge';
import { LoadingSkeleton } from '@/components/logina/LoadingSkeleton';
import { StatusTag } from '@/components/logina/StatusTag';
import { TaskName } from '@/components/logina/TaskName';
import { getMyAssignments, getTrace, getTracking } from '@/lib/api';
import { outcomeClass, outcomeIcon, outcomeLabelKey, reasonText } from '@/lib/outcome';
import { asStudentSees, plainTeacherText } from '@/lib/prompt-name';
import { qk } from '@/lib/query';
import { cn } from '@/lib/utils';

type Option = TraceDTO['before']['answer'];

/** One labelled line of a box: a small label, then the answer under it. */
function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** A choice as the mockup draws it: its letter, then its wording. */
function Choice({ option }: { option: Option }) {
  return <>{option.letter ? `${option.letter}. ${option.text}` : option.text}</>;
}

/** In the final box an unchanged choice only says so; a changed one shows its new wording. */
function FinalChoice({ option }: { option: Option & { changed: boolean } }) {
  const { t } = useTranslation();
  if (!option.changed) {
    return (
      <>
        {option.letter ? `${option.letter} ` : null}
        <span className="s13 muted">{t('teacher.t15.same')}</span>
      </>
    );
  }
  return (
    <>
      <Choice option={option} />
      <span className="newtag">{t('teacher.t15.changed')}</span>
    </>
  );
}

function HowSure({ n, note }: { n: number; note?: string }) {
  const { t } = useTranslation();
  return (
    <>
      <span className="num">{t('teacher.t15.outOfTen', { n })}</span>
      {note ? <span className="s13 muted">{` ${note}`}</span> : null}
    </>
  );
}

export function TracePage() {
  const { t, i18n } = useTranslation();
  const { id, slot } = useParams({ strict: false }) as { id: string; slot: Slot };
  const trace = useQuery({ queryKey: qk.trace(id, slot), queryFn: () => getTrace(id, slot) });
  const loadedAssignmentId = trace.data?.assignmentId;
  /** The class results are usually cached already; they carry the number the teacher saw on the grid. */
  const tracking = useQuery({ queryKey: qk.tracking(loadedAssignmentId ?? ''), queryFn: () => getTracking(loadedAssignmentId ?? ''), enabled: Boolean(loadedAssignmentId) });
  const assignments = useQuery({ queryKey: qk.myAssignments(), queryFn: getMyAssignments });
  if (!trace.data) return trace.isError ? <p className="muted">{t('errors.NOT_FOUND')}</p> : <LoadingSkeleton />;

  const { assignmentId, participantCode, isSimulated, releaseLabel, slotChips, questionStem, before, challenge, after, initialVerdict, finalVerdict } = trace.data;
  const participant = tracking.data?.participants.find((p) => p.attemptId === id);
  const lesson = assignments.data?.assignments.find((item) => item.assignmentId === assignmentId)?.lessonTitle;
  /** While the class results load there is no number yet: say only "Student", never a code that then flips. */
  const named = participant ? t('teacher.t14.student', { n: participant.displayNumber }) : (participantCode ?? t('teacher.t14.studentCol'));
  const person = tracking.isPending ? t('teacher.t14.studentCol') : named;
  const answerLabel = t(before.evidence ? 'student.think.statement' : 'student.think.answer');
  const time = (value: string) => new Date(value).toLocaleTimeString(i18n.language, { hour: 'numeric', minute: '2-digit' });
  const finalRight = finalVerdict.right;
  const verdictsDiffer = initialVerdict.right !== finalRight;

  return (
    <>
      <nav className="crumbs">
        <Link to="/t/lessons">{t('common.lessonSets')}</Link>
        <span>/</span>
        <Link to="/t/assignments/$id" params={{ id: assignmentId }}>{t('teacher.t14.title')}</Link>
        <span>/</span>
        <span>{person}</span>
      </nav>
      <BackLink to="/t/assignments/$id" params={{ id: assignmentId }} label={t('teacher.t14.backToTracking')} />
      <div className="track-head">
        <div className="row">
          <h1 className="h1 num">{person}</h1>
          {isSimulated ? <StatusTag kind="neutral">{t('teacher.t14.simulated')}</StatusTag> : null}
        </div>
        {lesson ? <p className="s15 m">{lesson}</p> : null}
        <p className="s13 muted">{t('teacher.t15.release', { slot, release: releaseLabel })}</p>
      </div>
      <div className="os-steps" role="group" aria-label={t('teacher.t15.tasks')}>
        {slotChips.map((chip) => {
          if (!chip.outcome) {
            return (
              <span key={chip.slot} className="os-step os-idle">
                <b className="os-step-top">
                  <span className="cr-sq cr-none" aria-hidden="true" />
                  {chip.slot}
                </b>{' '}
                <small>{t('teacher.t15.notAnswered')}</small>
              </span>
            );
          }
          const Icon = outcomeIcon[chip.outcome];
          const wording = t(outcomeLabelKey(chip.outcome));
          return (
            <Link
              key={chip.slot}
              to="/t/attempts/$id/trace/$slot"
              params={{ id, slot: chip.slot }}
              className="os-step"
              {...(chip.slot === slot ? { 'aria-current': 'page' as const } : {})}
            >
              <b className="os-step-top">
                <span className={cn('cr-sq cr-o', outcomeClass[chip.outcome])} aria-hidden="true">
                  <Icon className="ico" />
                </span>
                {chip.slot}
              </b>{' '}
              <small>{wording}</small>
            </Link>
          );
        })}
      </div>
      <section className="dash-card">
        <div className="dash-head">
          <h2 className="b"><TaskName slot={slot} /></h2>
          {participant?.flag ? <Badge kind={participant.flag === 'CONFIDENT_NEEDS_HELP' ? 'review' : 'info'}>{t(`flag.${participant.flag}`)}</Badge> : null}
        </div>
        <p className="s15 m">{questionStem}</p>
        <div className="os-three">
          <div>
            <h3>{t('teacher.t15.firstAt', { time: time(before.lockedAt) })}</h3>
            <dl className="os-ans">
              <Line label={answerLabel}><Choice option={before.answer} /></Line>
              {before.evidence ? <Line label={t('student.think.card')}><Choice option={before.evidence} /></Line> : null}
              <Line label={t('teacher.t15.howSure')}><HowSure n={before.confidence} /></Line>
            </dl>
          </div>
          <div className="os-mid">
            <h3>{t('teacher.t15.thinkSaw')}</h3>
            <p className="m">{asStudentSees(challenge.message)}</p>
            <p className="s13 sec">{t('teacher.t15.why', { reason: plainTeacherText(challenge.whySelected, t) })}</p>
          </div>
          <div>
            <h3>{t('teacher.t15.finalAt', { time: time(after.submittedAt) })}</h3>
            <dl className="os-ans">
              <Line label={answerLabel}><FinalChoice option={after.answer} /></Line>
              {after.evidence ? <Line label={t('student.think.card')}><FinalChoice option={after.evidence} /></Line> : null}
              <Line label={t('teacher.t15.howSure')}>
                <HowSure n={after.confidenceAfter} note={after.confidenceAfter === after.confidenceBefore ? t('teacher.t15.noChange') : t('teacher.t15.was', { n: after.confidenceBefore })} />
              </Line>
            </dl>
          </div>
        </div>
        <div className="os-why">
          <p className="s13 sec">
            <b>{t(finalRight ? 'teacher.t15.whyRight' : 'teacher.t15.whyWrong')}</b> {reasonText(t, finalVerdict)}
          </p>
          {verdictsDiffer ? (
            <p className="s13 sec">
              <b>{t(initialVerdict.right ? 'teacher.t15.firstWhyRight' : 'teacher.t15.firstWhyWrong')}</b> {reasonText(t, initialVerdict)}
            </p>
          ) : null}
        </div>
      </section>
      <p className="small muted">{t('teacher.t15.disclaimer')}</p>
    </>
  );
}
