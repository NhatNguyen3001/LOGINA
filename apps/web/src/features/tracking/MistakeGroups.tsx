import type { ClassTrackingDTO } from '@logina/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { TaskName } from '@/components/logina/TaskName';
import { Badge } from '@/components/ui/badge';
import { reasonText } from '@/lib/outcome';

/** Students who ended on the same wrong answer in the same task, largest group first (the API sorts them). */
export function MistakeGroups({ data }: { data: ClassTrackingDTO }) {
  const { t } = useTranslation();
  if (data.mistakes.length === 0) return <p className="dash-empty">{t('teacher.t14.noMistakes')}</p>;
  const numbers = new Map(data.participants.map((p) => [p.attemptId, p.displayNumber]));
  const number = (id: string) => numbers.get(id) ?? 0;
  return (
    <>
      <p className="s13 sec">{t('teacher.t14.mistakesNote')}</p>
      <div className="cr-mistakes">
        {data.mistakes.map((mistake) => (
          <section key={`${mistake.slot}|${mistake.reasonKey}|${JSON.stringify(mistake.reasonParams ?? {})}`} className="dash-card cr-mistake">
            <div className="dash-head">
              <span className="cr-n">
                <b className="num">{mistake.attemptIds.length}</b> <span className="s13 muted">{t('teacher.t14.studentsWord', { count: mistake.attemptIds.length })}</span>
              </span>
              <Badge kind="neutral"><TaskName slot={mistake.slot} /></Badge>
            </div>
            <h2>{reasonText(t, { right: false, ...mistake })}</h2>
            <ul className="cr-who" aria-label={t('teacher.t14.groupStudents')}>
              {[...mistake.attemptIds].sort((a, b) => number(a) - number(b)).map((id) => (
                <li key={id}>
                  <Link to="/t/attempts/$id/trace/$slot" params={{ id, slot: mistake.slot }} className="chip">{t('teacher.t14.student', { n: number(id) })}</Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
