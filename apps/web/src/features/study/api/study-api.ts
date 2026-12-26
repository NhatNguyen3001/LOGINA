import type { STUDY_ROUTES, StudyRouteName } from '@logina/contracts/study';
import type { z } from 'zod';

type Route<N extends StudyRouteName> = (typeof STUDY_ROUTES)[N];
export type RequestFor<N extends StudyRouteName> = Route<N>['request'] extends z.ZodType ? z.infer<Route<N>['request']> : void;
export type ResponseFor<N extends StudyRouteName> = z.infer<Route<N>['response']>;
export type StudyApi = { [N in StudyRouteName]: (req: RequestFor<N>, key?: string) => Promise<ResponseFor<N>> };

export class StudyApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: { code: string; message: string; retryable: boolean; currentStateVersion?: number },
    readonly retryAfterMs?: number,
  ) {
    super(body.code);
    this.name = 'StudyApiError';
  }
}

export class InvalidStudyResponse extends Error {
  constructor() {
    super('Invalid study response');
    this.name = 'InvalidStudyResponse';
  }
}

export class StudyIdentityLost extends Error {
  constructor() {
    super('Study identity was lost');
    this.name = 'StudyIdentityLost';
  }
}
