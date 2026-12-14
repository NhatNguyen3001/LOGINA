// Generated from the starter kit (starter-kit/fixtures/task-q5-initial.json). Synthetic data only.
import type { z } from 'zod';
import type { TaskRes } from '../../study/index.js';

export const taskQ5Initial = {
  "session": {
    "sessionId": "sse_01JFSYNTHET1C0000000000001",
    "studyId": "logina-study",
    "studyVersion": "synthetic-2026-12-v1",
    "status": "ACTIVE",
    "stage": "TASK",
    "endReason": null,
    "access": "OPEN",
    "stateVersion": 10,
    "startedAt": "2026-12-14T08:01:00.000Z",
    "expiresAt": "2026-12-14T11:01:00.000Z",
    "serverNow": "2026-12-14T08:02:00.000Z",
    "currentAttemptId": "sat_01JFSYNTHET1C0000000000003",
    "currentPhase": "INITIAL_ANSWERING",
    "currentEvaluationAttemptId": null,
    "evaluationTiming": "AFTER_EACH",
    "completedCount": 2,
    "skippedCount": 0,
    "totalQuestions": 6,
    "formB": "PENDING",
    "debriefStatus": "PENDING"
  },
  "question": {
    "attemptId": "sat_01JFSYNTHET1C0000000000003",
    "questionId": "q5-sum",
    "questionVersion": "synthetic-2026-12-v1",
    "questionIndex": 3,
    "totalQuestions": 6,
    "type": "Q5",
    "questionText": "[THỬ NGHIỆM] Điền hai số còn thiếu.",
    "evidence": [],
    "interaction": {
      "type": "Q5",
      "segments": [
        {
          "type": "TEXT",
          "text": "[THỬ NGHIỆM] Một lớp có 12 bạn nam và"
        },
        {
          "type": "BLANK",
          "id": "so-nu",
          "label": "Số bạn nữ"
        },
        {
          "type": "TEXT",
          "text": "bạn nữ, tổng cộng 30 bạn. Gấp đôi lớp đó là"
        },
        {
          "type": "BLANK",
          "id": "gap-doi",
          "label": "Gấp đôi"
        },
        {
          "type": "TEXT",
          "text": "bạn."
        }
      ],
      "maxChars": 200
    },
    "phase": "INITIAL_ANSWERING",
    "confidenceLevels": [
      1,
      2,
      3,
      4
    ],
    "draft": {
      "answer": {
        "type": "Q5",
        "responses": {
          "so-nu": "",
          "gap-doi": ""
        }
      },
      "confidence": null
    },
    "draftSeq": 0,
    "challenge": null
  }
} satisfies z.input<typeof TaskRes>;
