import type { Outcome, Verdict } from '@logina/contracts';
import type { TFunction } from 'i18next';

export const OUTCOMES: Outcome[] = ['RIGHT_RIGHT', 'WRONG_RIGHT', 'RIGHT_WRONG', 'WRONG_WRONG'];

export const outcomeClass: Record<Outcome, 'o-rr' | 'o-wr' | 'o-rw' | 'o-ww'> = {
  RIGHT_RIGHT: 'o-rr',
  WRONG_RIGHT: 'o-wr',
  RIGHT_WRONG: 'o-rw',
  WRONG_WRONG: 'o-ww',
};

export const outcomeLabelKey = (o: Outcome) => `outcome.${o}`;

/** The plain-language reason a verdict carries, in the reader's language. */
export const reasonText = (t: TFunction, v: Verdict): string => t(`why.${v.reasonKey}`, v.reasonParams) as string;
