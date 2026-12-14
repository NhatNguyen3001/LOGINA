// Generated from the starter kit (starter-kit/fixtures/information.json). Synthetic data only.
import type { z } from 'zod';
import type { StudyInformation } from '../../study/index.js';

export const information = {
  "studyId": "logina-study",
  "studyVersion": "synthetic-2026-12-v1",
  "informationVersion": "info-syn-1",
  "title": "[THỬ NGHIỆM] Thông tin về nghiên cứu",
  "body": "[THỬ NGHIỆM] Đây là văn bản giả dùng để kiểm thử. Nghiên cứu thật sẽ dùng văn bản đã được hội đồng đạo đức phê duyệt.",
  "estimatedMinutes": {
    "min": 10,
    "max": 20
  },
  "maxMinutes": 180,
  "locale": "vi",
  "contact": {
    "name": "[THỬ NGHIỆM] Nhóm nghiên cứu LOGINA",
    "email": "study-contact@example.invalid",
    "note": "[THỬ NGHIỆM] Địa chỉ giả, chỉ dùng để thử nghiệm."
  },
  "collectionOpen": true
} satisfies z.input<typeof StudyInformation>;
