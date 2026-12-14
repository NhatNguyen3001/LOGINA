// Generated from the starter kit (starter-kit/fixtures/form-b-declined.json). Synthetic data only.
import type { z } from 'zod';
import type { SessionRes } from '../../study/index.js';

export const formBDeclined = {
  "session": {
    "sessionId": "sse_01JFSYNTHET1C0000000000001",
    "studyId": "logina-study",
    "studyVersion": "synthetic-2026-12-v1",
    "status": "ENDED",
    "stage": "COMPLETE",
    "endReason": "COMPLETED",
    "access": "OPEN",
    "stateVersion": 42,
    "startedAt": "2026-12-14T08:01:00.000Z",
    "expiresAt": "2026-12-14T11:01:00.000Z",
    "serverNow": "2026-12-14T08:31:40.000Z",
    "currentAttemptId": null,
    "currentPhase": null,
    "currentEvaluationAttemptId": null,
    "evaluationTiming": "AFTER_EACH",
    "completedCount": 6,
    "skippedCount": 0,
    "totalQuestions": 6,
    "formB": "DECLINED",
    "debriefStatus": "ACKNOWLEDGED"
  }
} satisfies z.input<typeof SessionRes>;
