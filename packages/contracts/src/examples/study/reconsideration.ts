// Generated from the starter kit (starter-kit/fixtures/reconsideration.json). Synthetic data only.
import type { z } from 'zod';
import type { TaskRes } from '../../study/index.js';

export const reconsideration = {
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
  "question": {
    "attemptId": "sat_01JFSYNTHET1C0000000000001",
    "questionId": "q1-rainfall",
    "questionVersion": "synthetic-2026-12-v1",
    "questionIndex": 1,
    "totalQuestions": 6,
    "type": "Q1",
    "questionText": "[THỬ NGHIỆM] Theo bảng, tháng nào ở Thị trấn Mẫu có lượng mưa cao nhất?",
    "evidence": [
      {
        "id": "ev-rain-table",
        "type": "TABLE",
        "caption": "[THỬ NGHIỆM] Lượng mưa (mm), số liệu giả",
        "headers": [
          "Tháng",
          "Lượng mưa"
        ],
        "rows": [
          {
            "cells": [
              "6",
              "180"
            ]
          },
          {
            "cells": [
              "7",
              "240"
            ]
          },
          {
            "cells": [
              "8",
              "210"
            ]
          }
        ]
      }
    ],
    "interaction": {
      "type": "Q1",
      "options": [
        {
          "id": "thang-8",
          "text": "[THỬ NGHIỆM] Tháng 8"
        },
        {
          "id": "thang-6",
          "text": "[THỬ NGHIỆM] Tháng 6"
        },
        {
          "id": "thang-7",
          "text": "[THỬ NGHIỆM] Tháng 7"
        }
      ]
    },
    "phase": "RECONSIDERATION",
    "confidenceLevels": [
      1,
      2,
      3,
      4
    ],
    "draft": {
      "answer": {
        "type": "Q1",
        "optionId": "thang-6"
      },
      "confidence": null
    },
    "draftSeq": 0,
    "challenge": {
      "assignmentId": "sca_01JFSYNTHET1C0000000000001",
      "text": "[THỬ NGHIỆM] Theo phân tích, tháng 8 thường có mưa nhiều nhất."
    }
  }
} satisfies z.input<typeof TaskRes>;
