// Generated from the starter kit (starter-kit/fixtures/task-q4-initial.json). Synthetic data only.
import type { z } from 'zod';
import type { TaskRes } from '../../study/index.js';

export const taskQ4Initial = {
  "session": {
    "sessionId": "sse_01JFSYNTHET1C0000000000001",
    "studyId": "logina-study",
    "studyVersion": "synthetic-2026-12-v1",
    "status": "ACTIVE",
    "stage": "TASK",
    "endReason": null,
    "access": "OPEN",
    "stateVersion": 6,
    "startedAt": "2026-12-14T08:01:00.000Z",
    "expiresAt": "2026-12-14T11:01:00.000Z",
    "serverNow": "2026-12-14T08:02:00.000Z",
    "currentAttemptId": "sat_01JFSYNTHET1C0000000000002",
    "currentPhase": "INITIAL_ANSWERING",
    "currentEvaluationAttemptId": null,
    "evaluationTiming": "AFTER_EACH",
    "completedCount": 1,
    "skippedCount": 0,
    "totalQuestions": 6,
    "formB": "PENDING",
    "debriefStatus": "PENDING"
  },
  "question": {
    "attemptId": "sat_01JFSYNTHET1C0000000000002",
    "questionId": "q4-chart",
    "questionVersion": "synthetic-2026-12-v1",
    "questionIndex": 2,
    "totalQuestions": 6,
    "type": "Q4",
    "questionText": "[THỬ NGHIỆM] Ghép mỗi cột trong biểu đồ với mức của nó.",
    "evidence": [
      {
        "id": "ev-chart",
        "type": "CHART",
        "assetUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMjAiIGhlaWdodD0iMTgwIiB2aWV3Qm94PSIwIDAgMzIwIDE4MCIgcm9sZT0iaW1nIj48cmVjdCB3aWR0aD0iMzIwIiBoZWlnaHQ9IjE4MCIgZmlsbD0iI2ZmZiIvPjxnIGZpbGw9IiMzYjZlYTUiPjxyZWN0IHg9IjMwIiB5PSIxMDAiIHdpZHRoPSI1MCIgaGVpZ2h0PSI2MCIvPjxyZWN0IHg9IjEwMCIgeT0iNDAiIHdpZHRoPSI1MCIgaGVpZ2h0PSIxMjAiLz48cmVjdCB4PSIxNzAiIHk9IjcwIiB3aWR0aD0iNTAiIGhlaWdodD0iOTAiLz48cmVjdCB4PSIyNDAiIHk9IjEyMCIgd2lkdGg9IjUwIiBoZWlnaHQ9IjQwIi8+PC9nPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiBmb250LXNpemU9IjEyIiBmaWxsPSIjMjIyIj48dGV4dCB4PSI0MCIgeT0iMTc1Ij5BPC90ZXh0Pjx0ZXh0IHg9IjExMCIgeT0iMTc1Ij5CPC90ZXh0Pjx0ZXh0IHg9IjE4MCIgeT0iMTc1Ij5DPC90ZXh0Pjx0ZXh0IHg9IjI1MCIgeT0iMTc1Ij5EPC90ZXh0Pjx0ZXh0IHg9IjEwIiB5PSIyMCI+U1lOVEhFVElDPC90ZXh0PjwvZz48L3N2Zz4K",
        "alt": "[THỬ NGHIỆM] Biểu đồ cột giả: B cao nhất, rồi C, A, D."
      }
    ],
    "interaction": {
      "type": "Q4",
      "slots": [
        {
          "id": "cot-a",
          "text": "[THỬ NGHIỆM] Cột A"
        },
        {
          "id": "cot-b",
          "text": "[THỬ NGHIỆM] Cột B"
        },
        {
          "id": "cot-c",
          "text": "[THỬ NGHIỆM] Cột C"
        },
        {
          "id": "cot-d",
          "text": "[THỬ NGHIỆM] Cột D"
        }
      ],
      "cards": [
        {
          "id": "thap-nhat",
          "text": "[THỬ NGHIỆM] Thấp nhất"
        },
        {
          "id": "thu-ba",
          "text": "[THỬ NGHIỆM] Thứ ba"
        },
        {
          "id": "thu-hai",
          "text": "[THỬ NGHIỆM] Thứ hai"
        },
        {
          "id": "cao-nhat",
          "text": "[THỬ NGHIỆM] Cao nhất"
        }
      ]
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
        "type": "Q4",
        "placements": {
          "cot-a": null,
          "cot-b": null,
          "cot-c": null,
          "cot-d": null
        }
      },
      "confidence": null
    },
    "draftSeq": 0,
    "challenge": null
  }
} satisfies z.input<typeof TaskRes>;
