/** Collections by what withdrawal does with them (BUSINESS-LOGIC section 10). Every collection is in exactly one list. */

/** Deleted: the session document with everything under it, and its identity document (which holds the code ciphertext). */
export const DELETION_TARGETS = [
  'studySessions',
  'allocation',
  'attempts',
  'drafts',
  'commits',
  'assignment',
  'evaluations',
  'response',
  'clientEvents',
  'serverEvents',
  'operations',
  'sessionIdentities',
] as const;

export const KEPT_ON_WITHDRAWAL = ['consentRecords', 'participantCodes', 'withdrawnSessions', 'withdrawalRequests', 'studyAudit'] as const;

/** Not tied to one session. */
export const NOT_PER_SESSION = [
  'studies',
  'versions',
  'questions',
  'challenges',
  'studyControls',
  'studyCounters',
  'exportJobs',
  'included',
  'rateLimits',
] as const;
