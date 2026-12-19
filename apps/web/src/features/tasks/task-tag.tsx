import type { TasksOverviewDTO } from '@logina/contracts';
import { useTranslation } from 'react-i18next';
import { StatusTag, type TagKind } from '@/components/logina/StatusTag';
import type { RowState } from './row-state';

const KIND: Record<RowState, TagKind> = { approved: 'teacher', choice: 'block', failed: 'block', working: 'stale', fix: 'block', look: 'review', kept: 'teacher', ready: 'pass' };

interface TaskTagProps {
  state: RowState;
  /** How many things to fix or look at. */
  count?: number;
  /** What LOGINA is doing with it, while it works. */
  progress?: TasksOverviewDTO['slots'][number]['progress'];
}

/** The same words for a task's state in the table and on its own page. */
export function TaskTag({ state, count = 1, progress }: TaskTagProps) {
  const { t } = useTranslation();
  const working = progress === 'DRAFTING' || progress === 'TRANSLATING' ? progress : 'CHECKING';
  return <StatusTag kind={KIND[state]}>{state === 'working' ? t(`teacher.tasks.working.${working}`) : t(`teacher.tasks.state.${state}`, { count })}</StatusTag>;
}
