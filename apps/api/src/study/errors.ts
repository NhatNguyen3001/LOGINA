import { STUDY_ERRORS, type StudyErrorCode } from '@logina/contracts/study/internal';
import { AppError } from '@logina/db';

export interface StudyErrorOptions {
  currentStateVersion?: number;
  affectedRefs?: string[];
}

/** Status and the retry flag always come from the contract table. */
export class StudyError extends AppError {
  readonly retryable: boolean;
  readonly currentStateVersion: number | null;

  constructor(code: StudyErrorCode, message: string, opts: StudyErrorOptions = {}) {
    const { status, retryable } = STUDY_ERRORS[code];
    super(code, status, message, opts.affectedRefs);
    this.retryable = retryable;
    this.currentStateVersion = opts.currentStateVersion ?? null;
  }
}
