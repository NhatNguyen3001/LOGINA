import type { Outcome } from '@logina/contracts';
import { useTranslation } from 'react-i18next';
import { outcomeClass, outcomeLabelKey } from '@/lib/outcome';

/** A colour swatch plus the words. The words always show, so colour is never the only signal. */
export function OutcomeLabel({ outcome }: { outcome: Outcome }) {
  const { t } = useTranslation();
  return <span className={`outcome ${outcomeClass[outcome]}`}>{t(outcomeLabelKey(outcome))}</span>;
}
