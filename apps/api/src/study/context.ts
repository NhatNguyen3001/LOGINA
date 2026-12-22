export interface StudyAppEnv {
  Variables: {
    requestId: string;
    startedAt: number;
    /** Set on `/api/v1/study/*` only, by the study auth middleware. */
    uid: string;
  };
}
