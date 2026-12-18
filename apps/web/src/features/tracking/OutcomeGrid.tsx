import type { ClassTrackingDTO, Outcome, Slot } from '@logina/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { OutcomeLabel } from '@/components/logina/OutcomeLabel';
import { Badge } from '@/components/ui/badge';
import { outcomeClass, outcomeIcon, outcomeLabelKey, reasonText } from '@/lib/outcome';
import { cn } from '@/lib/utils';

type Person = ClassTrackingDTO['participants'][number];
type Mistake = ClassTrackingDTO['mistakes'][number];

const SLOTS: Slot[] = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'];
/** Student, five tasks, the badge. */
const COLUMNS = SLOTS.length + 2;

const byNumber = (a: Person, b: Person) => a.displayNumber - b.displayNumber;

function Square({ person, slot, highlight, mistake }: { person: Person; slot: Slot; highlight: Outcome | null; mistake: Mistake | undefined }) {
  const { t } = useTranslation();
  const outcome = person.outcomes[slot];
  const student = t('teacher.t14.student', { n: person.displayNumber });
  const fade = highlight !== null && outcome !== highlight;
  if (!outcome) {
    return <span role="img" aria-label={t('teacher.t14.square', { student, slot, outcome: t('teacher.t14.notSubmitted') })} className={cn('cr-sq cr-none', fade && 'cr-fade')} />;
  }
  const Icon = outcomeIcon[outcome];
  const confidence = person.confidences[slot];
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <Link
          to="/t/attempts/$id/trace/$slot"
          params={{ id: person.attemptId, slot }}
          aria-label={t('teacher.t14.square', { student, slot, outcome: t(outcomeLabelKey(outcome)) })}
          className={cn('cr-sq cr-o', outcomeClass[outcome], fade && 'cr-fade', highlight === outcome && 'cr-on')}
        >
          <Icon className="ico" aria-hidden="true" />
        </Link>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="cr-tip" side="bottom" sideOffset={8} collisionPadding={8}>
          <p className="cr-tip-who">{t('teacher.t14.tipTitle', { student, slot, task: t(`teacher.taskType.${slot}`) })}</p>
          <OutcomeLabel outcome={outcome} />
          {mistake ? <p>{reasonText(t, { right: false, ...mistake })}</p> : null}
          {confidence === undefined ? null : <p className="cr-tip-conf num">{t('teacher.t14.tipConfidence', { n: confidence })}</p>}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/**
 * Every student, every task: one row per student, one square per task. Students who need follow-up come last,
 * under a dashed line. The page never scrolls sideways; the grid does, inside its wrapper.
 */
export function OutcomeGrid({ data, highlight, onlyFollowUp }: { data: ClassTrackingDTO; highlight: Outcome | null; onlyFollowUp: boolean }) {
  const { t } = useTranslation();
  const [column, setColumn] = useState<Slot | null>(null);
  const others = data.participants.filter((p) => !p.needsFollowUp).sort(byNumber);
  const followUp = data.participants.filter((p) => p.needsFollowUp).sort(byNumber);
  /** The tracking call carries reasons only for answers that ended wrong, grouped as mistakes. */
  const mistakeOf = useMemo(() => {
    const found = new Map<string, Mistake>();
    for (const mistake of data.mistakes) for (const id of mistake.attemptIds) found.set(`${id}|${mistake.slot}`, mistake);
    return found;
  }, [data.mistakes]);
  const answered = (slot: Slot) => data.participants.filter((p) => p.outcomes[slot]).length;
  const tint = (slot: Slot) => (column === slot ? 'cr-incol' : undefined);

  const row = (person: Person) => {
    const first = SLOTS.find((slot) => person.outcomes[slot]);
    const name = t('teacher.t14.student', { n: person.displayNumber });
    return (
      <tr key={person.attemptId}>
        <th scope="row">{first ? <Link to="/t/attempts/$id/trace/$slot" params={{ id: person.attemptId, slot: first }}>{name}</Link> : name}</th>
        {SLOTS.map((slot) => (
          <td key={slot} className={tint(slot)} onMouseEnter={() => setColumn(slot)} onFocus={() => setColumn(slot)}>
            <Square person={person} slot={slot} highlight={highlight} mistake={mistakeOf.get(`${person.attemptId}|${slot}`)} />
          </td>
        ))}
        <td>{person.flag ? <Badge kind={person.flag === 'CONFIDENT_NEEDS_HELP' ? 'review' : 'info'}>{t(`flag.${person.flag}`)}</Badge> : null}</td>
      </tr>
    );
  };

  return (
    <Tooltip.Provider delayDuration={150}>
      <div className="tbl-wrap">
        <table className="cr-grid" aria-label={t('teacher.t14.gridTitle')} onMouseLeave={() => setColumn(null)} onBlur={() => setColumn(null)}>
          <thead>
            <tr>
              <th scope="col">{t('teacher.t14.studentCol')}</th>
              {SLOTS.map((slot) => (
                <th key={slot} scope="col" className={tint(slot)} onMouseEnter={() => setColumn(slot)}>
                  {slot}
                  <small>{t(`teacher.taskType.${slot}`)}</small>
                </th>
              ))}
              <th scope="col"><span className="vh">{t('teacher.t14.noteCol')}</span></th>
            </tr>
          </thead>
          {onlyFollowUp ? null : <tbody>{others.map(row)}</tbody>}
          {followUp.length > 0 ? (
            <tbody>
              <tr className="cr-gap">
                <th scope="rowgroup" colSpan={COLUMNS}>{t('teacher.t14.followUp')}</th>
              </tr>
              {followUp.map(row)}
            </tbody>
          ) : onlyFollowUp ? (
            <tbody>
              <tr>
                <td colSpan={COLUMNS} className="cr-none-row">{t('teacher.t14.noFollowUp')}</td>
              </tr>
            </tbody>
          ) : null}
          <tfoot>
            <tr>
              <th scope="row">{t('teacher.t14.rightAtEnd')}</th>
              {SLOTS.map((slot) => (
                <td key={slot} className={cn('num', tint(slot))}>{`${data.rightAtEndBySlot[slot]} ${t('teacher.t14.ofTotal', { total: answered(slot) })}`}</td>
              ))}
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </Tooltip.Provider>
  );
}
