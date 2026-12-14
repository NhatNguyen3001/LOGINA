// Generated from the starter kit (starter-kit/fixtures/challenge.json). Synthetic data only.
import type { z } from 'zod';
import type { ChallengeRes } from '../../study/index.js';

export const challenge = {
  "session": {
    "sessionId": "sse_01JFSYNTHET1C0000000000001",
    "studyId": "logina-study",
    "studyVersion": "synthetic-2026-12-v1",
    "status": "ACTIVE",
    "stage": "TASK",
    "endReason": null,
    "access": "OPEN",
    "stateVersion": 4,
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
  },
  "challenge": {
    "assignmentId": "sca_01JFSYNTHET1C0000000000001",
    "text": "[THỬ NGHIỆM] Theo phân tích, tháng 8 thường có mưa nhiều nhất."
  }
} satisfies z.input<typeof ChallengeRes>;
