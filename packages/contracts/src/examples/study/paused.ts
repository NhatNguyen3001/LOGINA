// Generated from the starter kit (starter-kit/fixtures/paused.json). Synthetic data only.
import type { z } from 'zod';
import type { SessionRes } from '../../study/index.js';

export const paused = {
  "session": {
    "sessionId": "sse_01JFSYNTHET1C0000000000001",
    "studyId": "logina-study",
    "studyVersion": "synthetic-2026-12-v1",
    "status": "PAUSED",
    "stage": "TASK",
    "endReason": null,
    "access": "OPEN",
    "stateVersion": 7,
    "startedAt": "2026-12-14T08:01:00.000Z",
    "expiresAt": "2026-12-14T11:01:00.000Z",
    "serverNow": "2026-12-14T08:02:00.000Z",
    "currentAttemptId": "sat_01JFSYNTHET1C0000000000001",
    "currentPhase": "RECONSIDERATION",
    "currentEvaluationAttemptId": null,
    "evaluationTiming": "AFTER_EACH",
    "completedCount": 0,
    "skippedCount": 0,
    "totalQuestions": 6,
    "formB": "PENDING",
    "debriefStatus": "PENDING"
  }
} satisfies z.input<typeof SessionRes>;
