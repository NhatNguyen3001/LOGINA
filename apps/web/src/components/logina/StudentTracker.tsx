import type { Phase, Slot } from '@logina/contracts';
import { ArrowUpDown, ChartColumn, Check, MessageSquare, PenLine, Scale, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export type TrackerSlot = { slot: Slot; state: 'done' | 'on' | 'todo' };

const ICON: Record<Slot, LucideIcon> = { Q1: ChartColumn, Q2: ArrowUpDown, Q3: Scale, Q4: MessageSquare, Q5: PenLine };

const STEPS = ['answer', 'lock', 'think'] as const;

const STEP_OF: Record<Phase, number> = {
  REASON: 0,
  CONFIDENCE_1: 1,
  LOCKED: 2,
  CHALLENGED: 2,
  RECONSIDER: 2,
  CONFIDENCE_2: 2,
  SUBMITTED: 3,
};

/** The five tasks in the top bar. Only the current one is spelled out; with a phase it also shows its three steps. */
export function StudentTracker({ slots, phase }: { slots: TrackerSlot[]; phase?: Phase }) {
  const { t } = useTranslation();
  const step = phase ? STEP_OF[phase] : null;
  const stepName = step !== null && step < STEPS.length ? t(`student.step.${STEPS[step]!}`) : null;
  return (
    <nav aria-label={t('student.shell.progress')}>
      <ol className="sb-mini">
        {slots.map(({ slot, state }) => {
          const name = t(`student.track.${slot}`);
          const Icon = state === 'done' ? Check : ICON[slot];
          return (
            <li key={slot} className={state === 'todo' ? '' : state} {...(state === 'on' ? { 'aria-current': 'step' as const } : {})}>
              <span className="st" {...(state === 'on' ? {} : { title: name })}>
                <Icon className="ico" aria-hidden="true" />
                {state === 'on' ? <span className="nm">{name}</span> : <span className="vh">{state === 'done' ? `${name}, ${t('common.done')}` : name}</span>}
                {state === 'on' && step !== null ? (
                  <>
                    <span className="sb-dots" aria-hidden="true">
                      {STEPS.map((item, index) => (
                        <i key={item} className={index < step ? 'done' : index === step ? 'now' : ''} />
                      ))}
                    </span>
                    {stepName ? (
                      <>
                        <span className="stepname" aria-hidden="true">{stepName}</span>
                        <span className="vh">{t('student.step.of', { n: step + 1, name: stepName })}</span>
                      </>
                    ) : null}
                  </>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
