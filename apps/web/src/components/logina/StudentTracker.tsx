import type { Phase, Slot } from '@logina/contracts';
import { ArrowUpDown, ChartColumn, MessageSquare, PenLine, Scale, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BarTracker, type StationState } from './BarTracker';

export type TrackerSlot = { slot: Slot; state: StationState };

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

/** The five tasks in the top bar. With a phase, the current one also shows its three steps. */
export function StudentTracker({ slots, phase }: { slots: TrackerSlot[]; phase?: Phase }) {
  const { t } = useTranslation();
  const step = phase ? STEP_OF[phase] : null;
  const stepName = step !== null && step < STEPS.length ? t(`student.step.${STEPS[step]!}`) : null;
  return (
    <BarTracker
      stations={slots.map(({ slot, state }) => ({ id: slot, name: t(`student.track.${slot}`), icon: ICON[slot], state }))}
      extra={step === null ? null : (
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
      )}
    />
  );
}
