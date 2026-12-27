import type { ReactNode } from 'react';
import { useStudyText } from '../i18n';

const MAX_STEPS = 6;

/**
 * Where the participant is. A question that is over looks the same whether it was answered or skipped, and
 * numbers stand in for question types, so nothing hints at a right answer or at what comes next.
 */
export function StudyProgress({ current, total, children }: { current: number; total: number; children?: ReactNode }) {
  const studyText = useStudyText();
  const steps = total > MAX_STEPS ? [current] : Array.from({ length: total }, (_, index) => index + 1);
  return (
    <>
      <div className="study-track">
        {steps.map((step) => step === current
          ? <span key={step} data-step="now">{studyText('study.common.progress', { current, total })}</span>
          : <span key={step} data-step={step < current ? 'over' : 'next'} aria-hidden>{step}</span>)}
      </div>
      {children}
    </>
  );
}
