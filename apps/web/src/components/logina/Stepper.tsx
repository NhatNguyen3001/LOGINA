import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const STEPS = [0, 1, 2] as const;
export type Step = (typeof STEPS)[number];

/** Steps 2 and 3 each end with the teacher's approval, and they say so. There are exactly two. */
const approvalOf = (step: Step, current: Step): string | null => {
  if (step === 0) return null;
  if (step === 2) return 'approveTasks';
  return current > step ? 'approvedMaterial' : 'approveMaterial';
};

export function Stepper({ current }: { current: Step }) {
  const { t } = useTranslation();
  return (
    <div className="steps">
      <ol>
        {STEPS.map((step) => {
          const approval = approvalOf(step, current);
          const classes = [step < current ? 'done' : '', step === current ? 'on' : '', approval ? 'gate' : ''];
          return (
            <li key={step} className={classes.filter(Boolean).join(' ')} {...(step === current ? { 'aria-current': 'step' as const } : {})}>
              <span className="n" aria-hidden="true">{step < current ? <Check className="ico" /> : step + 1}</span>
              {step < current ? <span className="vh">{t('common.done')}</span> : null}
              <span className="name">{t(`teacher.stepper.${step}`)}</span>
              {approval ? <span className="gi">{t(`teacher.stepGate.${approval}`)}</span> : null}
            </li>
          );
        })}
      </ol>
      <p className="steps-now" aria-hidden="true">{t('teacher.stepNow', { n: current + 1, name: t(`teacher.stepper.${current}`) })}</p>
    </div>
  );
}
