import type { Q4TaskBody } from '@logina/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { TurnHint, TurnTile } from './GainCostTiles';

type Check = NonNullable<Q4TaskBody['checks']>[number];

/** Things one would need to know: each tile turns over to say whether the lesson has it. Two counters keep score. */
export function LessonChecks({ checks }: { checks: Check[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const turn = (id: string) => setOpen((now) => (now.has(id) ? now : new Set(now).add(id)));

  const found = checks.filter((x) => x.inLesson && open.has(x.checkId)).length;
  const missing = checks.filter((x) => !x.inLesson && open.has(x.checkId)).length;

  return (
    <>
      <p className="fl-found" aria-live="polite">
        <span key={`in${found}`} className={cn('fl-in', found > 0 && 'hit')}>{t('student.material.q4.countIn', { n: found })}</span>
        <span key={`out${missing}`} className={cn('fl-out', missing > 0 && 'hit')}>{t('student.material.q4.countOut', { n: missing })}</span>
      </p>
      <div className="fl-tiles">
        {checks.map(({ checkId, text, inLesson, note }) => {
          const isOpen = open.has(checkId);
          return (
            <TurnTile key={checkId} open={isOpen} kind={inLesson ? 'fl-has' : 'fl-none'} onTurn={() => turn(checkId)}>
              <span className="fl-t-q">{text}</span>{' '}
              {isOpen ? (
                <span className="fl-t-a">
                  <span className="fl-t-k">{t(inLesson ? 'student.material.q4.in' : 'student.material.q4.out')}</span>{' '}
                  <span>{note}</span>
                </span>
              ) : (
                <TurnHint>{t('student.material.q4.check')}</TurnHint>
              )}
            </TurnTile>
          );
        })}
      </div>
    </>
  );
}

/** Read-only: every check already turned, with its label and note, and no counters. */
export function CheckList({ checks }: { checks: Check[] }) {
  const { t } = useTranslation();
  return (
    <ul className="fl-tiles">
      {checks.map(({ checkId, text, inLesson, note }) => (
        <li key={checkId} className={cn('fl-tile open fl-still', inLesson ? 'fl-has' : 'fl-none')}>
          <span className="fl-t-q">{text}</span>{' '}
          <span className="fl-t-a">
            <span className="fl-t-k">{t(inLesson ? 'student.material.q4.in' : 'student.material.q4.out')}</span> <span>{note}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
