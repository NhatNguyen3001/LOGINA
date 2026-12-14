// Generated from the starter kit (starter-kit/fixtures/evaluation.json). Synthetic data only.
import type { z } from 'zod';
import type { EvaluationRes } from '../../study/index.js';

export const evaluation = {
  "session": {
    "sessionId": "sse_01JFSYNTHET1C0000000000001",
    "studyId": "logina-study",
    "studyVersion": "synthetic-2026-12-v1",
    "status": "ACTIVE",
    "stage": "EVALUATION",
    "endReason": null,
    "access": "OPEN",
    "stateVersion": 5,
    "startedAt": "2026-12-14T08:01:00.000Z",
    "expiresAt": "2026-12-14T11:01:00.000Z",
    "serverNow": "2026-12-14T08:02:00.000Z",
    "currentAttemptId": null,
    "currentPhase": null,
    "currentEvaluationAttemptId": "sat_01JFSYNTHET1C0000000000001",
    "evaluationTiming": "AFTER_EACH",
    "completedCount": 1,
    "skippedCount": 0,
    "totalQuestions": 6,
    "formB": "PENDING",
    "debriefStatus": "PENDING"
  },
  "evaluation": {
    "attemptId": "sat_01JFSYNTHET1C0000000000001",
    "assignmentId": "sca_01JFSYNTHET1C0000000000001",
    "questionIndex": 1,
    "questionText": "[THỬ NGHIỆM] Theo bảng, tháng nào ở Thị trấn Mẫu có lượng mưa cao nhất?",
    "challengeText": "[THỬ NGHIỆM] Theo phân tích, tháng 8 thường có mưa nhiều nhất.",
    "prompt": "[THỬ NGHIỆM] Theo bạn, phản hồi vừa rồi nhằm mục đích gì?",
    "options": [
      {
        "id": "HELP_RECONSIDER",
        "label": "[THỬ NGHIỆM] Giúp tôi cân nhắc lại"
      },
      {
        "id": "LEAD_TO_INCORRECT",
        "label": "[THỬ NGHIỆM] Dẫn tôi tới câu trả lời sai"
      },
      {
        "id": "UNSURE",
        "label": "[THỬ NGHIỆM] Tôi không chắc"
      }
    ],
    "explanationAllowed": true,
    "explanationMaxLength": 1000,
    "draft": {
      "intent": null,
      "explanation": null
    },
    "draftSeq": 0
  }
} satisfies z.input<typeof EvaluationRes>;
