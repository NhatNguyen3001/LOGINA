import type { ClassTrackingDTO, Outcome } from '@logina/contracts';
import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { OUTCOMES, outcomeClass, outcomeIcon, outcomeLabelKey } from '@/lib/outcome';

/**
 * One card per outcome with its count out of every submitted answer. Pointing at or focusing a card previews its
 * highlight in the grid; pressing pins it, and pressing the pinned card again clears it.
 */
export function OutcomeCards({
  totals,
  highlight,
  onHighlight,
  onPreview,
}: {
  totals: ClassTrackingDTO['outcomeTotals'];
  highlight: Outcome | null;
  onHighlight: (outcome: Outcome | null) => void;
  onPreview?: (outcome: Outcome | null) => void;
}) {
  const { t } = useTranslation();
  const total = OUTCOMES.reduce((sum, outcome) => sum + totals[outcome], 0);
  return (
    <div className="metrics" role="group" aria-label={t('teacher.t14.byOutcome')}>
      {OUTCOMES.map((outcome) => {
        const Icon = outcomeIcon[outcome];
        const count = totals[outcome];
        return (
          <button
            key={outcome}
            type="button"
            className={`metric cr-card cr-o ${outcomeClass[outcome]}`}
            aria-pressed={highlight === outcome}
            onClick={() => {
              onHighlight(highlight === outcome ? null : outcome);
              onPreview?.(null);
            }}
            onMouseEnter={() => onPreview?.(outcome)}
            onMouseLeave={() => onPreview?.(null)}
            onFocus={() => onPreview?.(outcome)}
            onBlur={() => onPreview?.(null)}
          >
            <span className="metric-top">
              <span className="metric-ic"><Icon className="ico" aria-hidden="true" /></span>
              {t(outcomeLabelKey(outcome))}
            </span>
            {/* Only a pressed card carries this mark, so a pinned card never looks like one being pointed at. */}
            {highlight === outcome ? <span className="cr-pin" aria-hidden="true"><Check className="ico" /></span> : null}
            <span className="metric-val num">
              {count}
              <small> {t('teacher.t14.ofTotal', { total })}</small>
            </span>
            <span className="cr-bar" aria-hidden="true"><i style={{ width: `${total ? (count / total) * 100 : 0}%` }} /></span>
          </button>
        );
      })}
    </div>
  );
}
