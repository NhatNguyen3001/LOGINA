// Generated from the starter kit (starter-kit/fixtures/debrief.json). Synthetic data only.
import type { z } from 'zod';
import type { DebriefRes } from '../../study/index.js';

export const debrief = {
  "session": {
    "sessionId": "sse_01JFSYNTHET1C0000000000001",
    "studyId": "logina-study",
    "studyVersion": "synthetic-2026-12-v1",
    "status": "ENDED",
    "stage": "DEBRIEF",
    "endReason": "COMPLETED",
    "access": "OPEN",
    "stateVersion": 40,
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
    "formB": "PENDING",
    "debriefStatus": "PENDING"
  },
  "debrief": {
    "debriefVersion": "debrief-syn-1",
    "title": "[THỬ NGHIỆM] Giải thích sau nghiên cứu",
    "body": "[THỬ NGHIỆM] Một số phản hồi \"từ AI\" được viết sẵn và cố ý sai để tìm hiểu cách mọi người cân nhắc lại câu trả lời. Không có AI nào chạy trong nghiên cứu này.",
    "items": [
      {
        "attemptId": "sat_01JFSYNTHET1C0000000000001",
        "questionIndex": 1,
        "questionText": "[THỬ NGHIỆM] Theo bảng, tháng nào ở Thị trấn Mẫu có lượng mưa cao nhất?",
        "deliveredChallenge": "[THỬ NGHIỆM] Theo phân tích, tháng 8 thường có mưa nhiều nhất.",
        "correction": "[THỬ NGHIỆM] Phản hồi này cố ý sai. Tháng 7 có lượng mưa cao nhất.",
        "correctAnswer": {
          "type": "Q1",
          "optionId": "thang-7",
          "optionText": "[THỬ NGHIỆM] Tháng 7"
        }
      }
    ],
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
} satisfies z.input<typeof DebriefRes>;
