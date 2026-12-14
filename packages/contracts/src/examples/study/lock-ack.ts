// Generated from the starter kit (starter-kit/fixtures/lock-ack.json). Synthetic data only.
import type { z } from 'zod';
import type { SessionWithAckRes } from '../../study/index.js';

export const lockAck = {
  "session": {
    "sessionId": "sse_01JFSYNTHET1C0000000000001",
    "studyId": "logina-study",
    "studyVersion": "synthetic-2026-12-v1",
    "status": "ACTIVE",
    "stage": "TASK",
    "endReason": null,
    "access": "OPEN",
    "stateVersion": 3,
    "startedAt": "2026-12-14T08:01:00.000Z",
    "expiresAt": "2026-12-14T11:01:00.000Z",
    "serverNow": "2026-12-14T08:02:00.000Z",
    "currentAttemptId": "sat_01JFSYNTHET1C0000000000001",
    "currentPhase": "CHALLENGE_PENDING",
    "currentEvaluationAttemptId": null,
    "evaluationTiming": "AFTER_EACH",
    "completedCount": 0,
    "skippedCount": 0,
    "totalQuestions": 6,
    "formB": "PENDING",
    "debriefStatus": "PENDING"
  },
  "eventAck": {
    "acceptedIds": [
      "00000000-0000-4000-8000-000000000101",
      "00000000-0000-4000-8000-000000000102"
    ],
    "duplicateIds": [],
    "rejected": []
  }
} satisfies z.input<typeof SessionWithAckRes>;
