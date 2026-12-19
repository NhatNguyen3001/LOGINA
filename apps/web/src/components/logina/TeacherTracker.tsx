import { FileSearch, FileUp, ListChecks } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BarTracker } from './BarTracker';

const STEPS = [FileUp, FileSearch, ListChecks] as const;
export type Step = 0 | 1 | 2;

/** The three steps of a lesson set in the top bar. Steps 2 and 3 each end with the teacher's approval, and they say so. */
export function TeacherTracker({ current }: { current: Step }) {
  const { t } = useTranslation();
  return (
    <BarTracker
      stations={STEPS.map((icon, index) => ({ id: String(index), name: t(`teacher.stepper.${index}`), icon, state: index < current ? 'done' : index === current ? 'on' : 'todo' }))}
      extra={current === 0 ? null : <span className="stepname">{t(current === 1 ? 'teacher.stepGate.approveMaterial' : 'teacher.stepGate.approveTasks')}</span>}
    />
  );
}
