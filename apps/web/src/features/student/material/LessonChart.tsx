import type { LessonTable } from '@logina/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readableSourceRefs } from '@/lib/source-refs';
import { cn } from '@/lib/utils';

/** The thin marker shows the column before the chosen one; the first column is compared with the next. */
const markerOf = (column: number) => (column === 0 ? 1 : column - 1);

const pct = (value: number, top: number) => Math.min(100, Math.max(0, (value / top) * 100));

/** How many decimals a figure needs, at most 2. */
const placesOf = (value: number) => [0, 1].find((d) => Number(value.toFixed(d)) === value) ?? 2;

/** A table from the lesson drawn as bars: switch the column, see the other one as a thin line, select a bar to compare. */
export function LessonChart({ table }: { table: LessonTable }) {
  const { t, i18n } = useTranslation();
  const [column, setColumn] = useState(0);
  const [row, setRow] = useState<number | null>(null);

  const all = table.rows.flatMap((r) => r.values);
  /** As many decimals as the table has, up to 2, the same for every figure so the columns line up. */
  const decimals = Math.max(0, ...all.map(placesOf));
  const unit = table.caption.includes('%') ? '%' : '';
  /** The largest figure rounded up to the next 10, so the bars keep their scale when the column changes. */
  const top = Math.max(10, Math.ceil(Math.max(...all) / 10) * 10);
  const format = new Intl.NumberFormat(i18n.language, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  /** Rounded first, so a tiny negative never prints as "-0". */
  const rounded = (v: number) => {
    const r = Number(v.toFixed(decimals));
    return r === 0 ? 0 : r;
  };
  const num = (v: number) => format.format(rounded(v));
  const val = (v: number | undefined) => (v === undefined ? '–' : `${num(v)}${unit}`);

  const marker = markerOf(column);
  const [first, second] = column < marker ? [column, marker] : [marker, column];
  const colName = (i: number) => table.columns[i] ?? '';

  /** From the rounded figures on screen, so the words can never disagree with the numbers shown. */
  const change = (a: number | undefined, b: number | undefined) => {
    if (a === undefined || b === undefined) return '';
    const d = rounded(rounded(b) - rounded(a));
    if (d === 0) return t('student.material.q1.same');
    const key = d > 0 ? (unit ? 'upPoints' : 'up') : unit ? 'downPoints' : 'down';
    return t(`student.material.q1.${key}`, { d: num(Math.abs(d)) });
  };

  const chosen = row === null ? undefined : table.rows[row];
  const source = readableSourceRefs([table.sourceRef], t);

  return (
    <>
      <div className="fl-cols" role="group" aria-label={t('student.material.q1.columns')}>
        {table.columns.map((name, i) => (
          <button key={`${i}-${name}`} type="button" aria-pressed={i === column} onClick={() => setColumn(i)}>
            {name}
          </button>
        ))}
      </div>
      <ul className="fl-bars" aria-label={table.caption}>
        {table.rows.map((r, i) => {
          const now = r.values[column];
          const other = r.values[marker];
          const at = other === undefined ? null : pct(other, top);
          return (
            <li key={`${i}-${r.label}`}>
              <button type="button" className={cn('fl-bar', i === row && 'sel')} aria-pressed={i === row} onClick={() => setRow(i)}>
                <span className="fl-bar-nm">{r.label}</span>{' '}
                <span className="fl-bar-val">{val(now)}</span>{' '}
                <span className="fl-trk">
                  <span className="fl-fill" style={{ width: `${now === undefined ? 0 : pct(now, top)}%` }} />
                  {at === null ? null : (
                    <span className="fl-mark" style={{ left: `calc(${at}% - 1px)` }}>
                      <span className={cn('fl-tip', at < 25 && 'fl-tip-l', at > 75 && 'fl-tip-r')}>{t('student.material.q1.marker', { col: colName(marker), value: val(other) })}</span>
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="fl-say" aria-live="polite">
        {chosen ? (
          <>
            <b>{chosen.label}:</b>{' '}
            {t('student.material.q1.say', { a: val(chosen.values[first]), colA: colName(first), b: val(chosen.values[second]), colB: colName(second) })}{' '}
            {change(chosen.values[first], chosen.values[second])}
          </>
        ) : (
          t('student.material.q1.prompt', { a: colName(first), b: colName(second) })
        )}
      </p>
      <div className="fl-key" aria-hidden="true">
        <span>
          <i className="fl-k-fill" />
          {colName(column)}
        </span>
        <span>
          <i className="fl-k-mark" />
          {colName(marker)}
        </span>
      </div>
      <p className="fl-src">
        <span>{table.caption}</span>
        {source ? <span>{t('student.material.source', { ref: source })}</span> : null}
      </p>
    </>
  );
}
