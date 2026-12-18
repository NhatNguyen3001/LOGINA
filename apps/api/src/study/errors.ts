import { AppError, type HttpStatus } from '@logina/db';

export interface StudyErrorOptions {
  retryable?: boolean;
  currentStateVersion?: number;
  affectedRefs?: string[];
}

export class StudyError extends AppError {
  readonly retryable: boolean;
  readonly currentStateVersion: number | null;

  constructor(code: string, status: HttpStatus, message: string, opts: StudyErrorOptions = {}) {
    super(code, status, message, opts.affectedRefs);
    this.retryable = opts.retryable ?? status >= 500;
    this.currentStateVersion = opts.currentStateVersion ?? null;
  }
}
