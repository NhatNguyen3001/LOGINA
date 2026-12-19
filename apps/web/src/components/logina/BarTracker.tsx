import { Check, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export type StationState = 'done' | 'on' | 'todo';
export interface Station {
  id: string;
  name: string;
  icon: LucideIcon;
  state: StationState;
}

/** The stations in the top bar, the same on both sides. Only the current one is spelled out; `extra` sits beside its name. */
export function BarTracker({ stations, extra }: { stations: Station[]; extra?: ReactNode }) {
  const { t } = useTranslation();
  const on = stations.find((item) => item.state === 'on')?.id;
  /** Only the station just left as done gets the pop; ticks that were already there stay still. */
  const [seen, setSeen] = useState<{ on: string | undefined; fresh: string | undefined }>({ on, fresh: undefined });
  if (seen.on !== on) {
    const leftDone = stations.some((item) => item.id === seen.on && item.state === 'done');
    setSeen({ on, fresh: leftDone ? seen.on : seen.fresh });
  }
  return (
    <nav aria-label={t('common.progress')}>
      <ol className="sb-mini">
        {stations.map(({ id, name, icon, state }) => {
          const Icon = state === 'done' ? Check : icon;
          return (
            <li key={id} className={state === 'done' && seen.fresh === id ? 'done fresh' : state === 'todo' ? '' : state} {...(state === 'on' ? { 'aria-current': 'step' as const } : {})}>
              <span className="st" {...(state === 'on' ? {} : { 'data-name': name })}>
                <Icon className="ico" aria-hidden="true" />
                {state === 'on' ? <span className="nm">{name}</span> : <span className="vh">{state === 'done' ? `${name}, ${t('common.done')}` : name}</span>}
                {state === 'on' ? extra : null}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
