export type DataUse =
  | 'EXCLUDED_WITHDRAWN'
  | 'NOT_ENDED'
  | 'SYNTHETIC_ONLY'
  | 'RESTRICTED_WINDOW_OPEN'
  | 'RESEARCH_ELIGIBLE'
  | 'EXCLUDED_NO_FORM_B';

export interface DataUseInput {
  isSynthetic: boolean;
  status: string;
  endedAt: string | null;
  formB: { decision: 'PENDING' | 'ACCEPTED' | 'DECLINED' };
  dataUseGate: 'OPEN' | 'BLOCKED';
}

const DAY_MS = 86_400_000;

/** BUSINESS-LOGIC section 7: the only thing the export trusts. The first matching row wins. */
export function deriveDataUse(session: DataUseInput, tombstone: boolean, now: Date, withdrawalWindowDays: number): DataUse {
  if (tombstone || session.dataUseGate === 'BLOCKED') return 'EXCLUDED_WITHDRAWN';
  if (session.status !== 'ENDED' || !session.endedAt) return 'NOT_ENDED';
  if (session.isSynthetic) return 'SYNTHETIC_ONLY';
  if (now.getTime() < Date.parse(session.endedAt) + withdrawalWindowDays * DAY_MS) return 'RESTRICTED_WINDOW_OPEN';
  return session.formB.decision === 'ACCEPTED' ? 'RESEARCH_ELIGIBLE' : 'EXCLUDED_NO_FORM_B';
}
