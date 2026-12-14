// Generated from the starter kit (starter-kit/fixtures/about.json). Synthetic data only.
import type { z } from 'zod';
import type { AboutView } from '../../study/index.js';

export const about = {
  "aboutVersion": "about-syn-1",
  "title": "[THỬ NGHIỆM] Về nghiên cứu này",
  "body": "[THỬ NGHIỆM] Nếu bạn đã tham gia nhưng không mở lại được phiên của mình: một số phản hồi trong bài là cố ý sai. Hãy liên hệ nhóm nghiên cứu nếu bạn muốn biết thêm hoặc rút dữ liệu.",
  "contact": {
    "name": "[THỬ NGHIỆM] Nhóm nghiên cứu LOGINA",
    "email": "study-contact@example.invalid",
    "note": "[THỬ NGHIỆM] Địa chỉ giả, chỉ dùng để thử nghiệm."
  }
} satisfies z.input<typeof AboutView>;
