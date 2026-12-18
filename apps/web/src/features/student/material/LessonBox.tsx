import type { Q1TaskBody, Q2TaskBody, Q3TaskBody, Q4TaskBody, Q5TaskBody, Slot } from '@logina/contracts';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FactDeck } from './FactDeck';
import { LessonLines, hasLine } from './FlipLine';
import { GainCostTiles } from './GainCostTiles';
import { LessonChart } from './LessonChart';
import { LessonChecks } from './LessonChecks';

export type LessonBody = Q1TaskBody | Q2TaskBody | Q3TaskBody | Q4TaskBody | Q5TaskBody | undefined;

/**
 * Whether this slot's body carries lesson material. A release approved before the material existed has none, and then
 * nothing is shown. Q3's costs are part of every Q3 task, so its material is the gains.
 */
export function hasLessonMaterial(slot: Slot, body: LessonBody): boolean {
  if (!body) return false;
  if (slot === 'Q1') return Boolean((body as Q1TaskBody).material?.table);
  if (slot === 'Q2') return ((body as Q2TaskBody).cards ?? []).some(hasLine);
  if (slot === 'Q3') return ((body as Q3TaskBody).options ?? []).some((option) => option.gains?.length);
  if (slot === 'Q4') return Boolean((body as Q4TaskBody).checks?.length);
  return Boolean((body as Q5TaskBody).facts?.length);
}

/** Whether the task page sits beside a "From the lesson" box. Q2's lines live on its own cards instead. */
export const showsLessonBox = (slot: Slot, body: LessonBody): boolean => slot !== 'Q2' && hasLessonMaterial(slot, body);

interface LessonBoxProps {
  slot: Slot;
  body: LessonBody;
  /** On "See why": Q2's lines are listed as turned cards, since there is no ranking there to put them on. */
  readOnly?: boolean;
}

/** The titled box of things to work with from the lesson, with the piece that fits the task. */
export function LessonBox({ slot, body, readOnly = false }: LessonBoxProps) {
  const { t } = useTranslation();
  const id = useId();
  if (!body || !hasLessonMaterial(slot, body)) return null;

  let how: string | null = null;
  let content: ReactNode;
  if (slot === 'Q1') {
    how = t('student.material.q1.how');
    content = <LessonChart table={(body as Q1TaskBody).material!.table} />;
  } else if (slot === 'Q2') {
    if (!readOnly) return null;
    content = <LessonLines body={body as Q2TaskBody} />;
  } else if (slot === 'Q3') {
    how = t('student.material.q3.how');
    content = <GainCostTiles body={body as Q3TaskBody} />;
  } else if (slot === 'Q4') {
    how = t('student.material.q4.how');
    content = <LessonChecks checks={(body as Q4TaskBody).checks!} />;
  } else {
    how = t('student.material.q5.how');
    content = <FactDeck facts={(body as Q5TaskBody).facts!} />;
  }

  return (
    <section className="fl-box" aria-labelledby={id}>
      <h2 id={id}>{t('student.material.title')}</h2>
      {how ? <p className="fl-how">{how}</p> : null}
      {content}
    </section>
  );
}
