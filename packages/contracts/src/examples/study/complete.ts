// Generated from the starter kit (starter-kit/fixtures/complete.json). Synthetic data only.
import type { z } from 'zod';
import type { CompletionRes } from '../../study/index.js';

export const complete = {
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
    "formB": "ACCEPTED",
    "debriefStatus": "ACKNOWLEDGED"
  },
  "completion": {
    "title": "[THỬ NGHIỆM] Cảm ơn bạn",
    "body": "[THỬ NGHIỆM] Bạn đã hoàn thành. Hãy giữ mã của bạn nếu muốn rút dữ liệu.",
    "participantCode": "7K3QP-M2XRA-2",
    "withdrawal": {
      "instructions": "[THỬ NGHIỆM] Để rút dữ liệu, gửi mã của bạn tới địa chỉ liên hệ bên dưới.",
      "deadlineText": "[THỬ NGHIỆM] Bạn có thể rút dữ liệu trong 14 ngày."
    },
    "contact": {
      "name": "[THỬ NGHIỆM] Nhóm nghiên cứu LOGINA",
      "email": "study-contact@example.invalid",
      "note": "[THỬ NGHIỆM] Địa chỉ giả, chỉ dùng để thử nghiệm."
    }
  }
} satisfies z.input<typeof CompletionRes>;
