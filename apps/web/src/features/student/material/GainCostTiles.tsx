import type { Q3TaskBody } from '@logina/contracts';
import { RotateCw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

/** One tile that turns over once and stays open. */
export function TurnTile({ open, kind, onTurn, children }: { open: boolean; kind: string; onTurn: () => void; children: ReactNode }) {
  return (
    <button type="button" className={cn('fl-tile', kind, open && 'open')} onClick={onTurn}>
      {children}
    </button>
  );
}

export function TurnHint({ children }: { children: ReactNode }) {
  return (
    <span className="fl-t-hint">
      {children}
      <RotateCw className="ico" aria-hidden="true" />
    </span>
  );
}

/** One column per option that has gains or costs, lettered as in the choices; its tiles are the gains, then the costs. */
function columnsOf(body: Q3TaskBody, labels: { gain: string; cost: string }) {
  return body.options
    .map((option, index) => {
      const gains = (option.gains ?? []).map((text, i) => ({ id: `g:${option.optionId}:${i}`, text }));
      const costs = body.tradeOffs.filter((x) => x.optionId === option.optionId).map((x) => ({ id: `c:${x.tradeOffId}`, text: x.text }));
      const tiles = [...gains.map((x) => ({ ...x, kind: 'fl-gain', label: labels.gain })), ...costs.map((x) => ({ ...x, kind: 'fl-cost', label: labels.cost }))];
      return { option, letter: LETTERS[index] ?? String(index + 1), gains, costs, tiles };
    })
    .filter((column) => column.tiles.length > 0);
}

/** For each option: what it gains and what it costs, as tiles to turn over, with a count under the option. */
export function GainCostTiles({ body }: { body: Q3TaskBody }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const turn = (id: string) => setOpen((now) => (now.has(id) ? now : new Set(now).add(id)));

  const columns = columnsOf(body, { gain: t('student.material.q3.gain'), cost: t('student.material.q3.cost') });

  const count = (items: { id: string }[]) => items.filter((x) => open.has(x.id)).length;

  return (
    <div className="fl-roads">
      {columns.map(({ option, letter, gains, costs, tiles }) => {
        const g = count(gains);
        const c = count(costs);
        return (
          <div key={option.optionId} className="fl-road">
            <h3>
              {letter}. {option.text}
            </h3>
            <p className="fl-tally" aria-live="polite">
              {gains.length ? <span key={`g${g}`} className={cn('fl-g', g > 0 && 'hit')}>{t('student.material.q3.gains', { n: g, total: gains.length })}</span> : null}
              {costs.length ? <span key={`c${c}`} className={cn('fl-c', c > 0 && 'hit')}>{t('student.material.q3.costs', { n: c, total: costs.length })}</span> : null}
            </p>
            {tiles.map(({ id, text, kind, label }) => (
              <TurnTile key={id} open={open.has(id)} kind={kind} onTurn={() => turn(id)}>
                <span className="fl-t-k">{label}</span>{' '}
                {open.has(id) ? <span className="fl-t-a">{text}</span> : <TurnHint>{t('student.material.q3.turn')}</TurnHint>}
              </TurnTile>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** Read-only: every gain and cost already open, with no tallies. */
export function GainCostList({ body }: { body: Q3TaskBody }) {
  const { t } = useTranslation();
  return (
    <div className="fl-roads">
      {columnsOf(body, { gain: t('student.material.q3.gain'), cost: t('student.material.q3.cost') }).map(({ option, letter, tiles }) => (
        <div key={option.optionId} className="fl-road">
          <h3>
            {letter}. {option.text}
          </h3>
          <ul className="fl-still-list">
            {tiles.map(({ id, text, kind, label }) => (
              <li key={id} className={cn('fl-tile open fl-still', kind)}>
                <span className="fl-t-k">{label}</span> <span className="fl-t-a">{text}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
