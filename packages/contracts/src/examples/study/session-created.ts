// Generated from the starter kit (starter-kit/fixtures/session-created.json). Synthetic data only.
import type { z } from 'zod';
import type { CreateSessionRes } from '../../study/index.js';

export const sessionCreated = {
  "session": {
    "sessionId": "sse_01JFSYNTHET1C0000000000001",
    "studyId": "logina-study",
    "studyVersion": "synthetic-2026-12-v1",
    "status": "CREATED",
    "stage": "INSTRUCTIONS",
    "endReason": null,
    "access": "OPEN",
    "stateVersion": 1,
    "startedAt": null,
    "expiresAt": null,
    "serverNow": "2026-12-14T08:00:30.000Z",
    "currentAttemptId": null,
    "currentPhase": null,
    "currentEvaluationAttemptId": null,
    "evaluationTiming": "AFTER_EACH",
    "completedCount": 0,
    "skippedCount": 0,
    "totalQuestions": 6,
    "formB": "PENDING",
    "debriefStatus": "PENDING"
  },
  "participantCode": "7K3QP-M2XRA-2"
} satisfies z.input<typeof CreateSessionRes>;
