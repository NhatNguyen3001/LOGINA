// Generated from the starter kit (starter-kit/fixtures/forms.json). Synthetic data only.
import type { z } from 'zod';
import type { FormsRes } from '../../study/index.js';

export const forms = {
  "formA": {
    "version": "form-a-syn-1",
    "title": "[THỬ NGHIỆM] Phiếu đồng ý A",
    "body": "[THỬ NGHIỆM] Bạn đồng ý tham gia phần làm bài. Bạn có thể dừng bất cứ lúc nào.",
    "statements": [
      {
        "id": "a-read-info",
        "text": "[THỬ NGHIỆM] Tôi đã đọc thông tin về nghiên cứu.",
        "required": true
      },
      {
        "id": "a-voluntary",
        "text": "[THỬ NGHIỆM] Tôi tham gia một cách tự nguyện.",
        "required": true
      }
    ]
  },
  "formB": {
    "version": "form-b-syn-1",
    "title": "[THỬ NGHIỆM] Phiếu đồng ý B",
    "body": "[THỬ NGHIỆM] Sau khi đọc phần giải thích, bạn quyết định có cho phép dùng dữ liệu của mình hay không.",
    "statements": [
      {
        "id": "b-debriefed",
        "text": "[THỬ NGHIỆM] Tôi đã đọc phần giải thích sau nghiên cứu.",
        "required": true
      },
      {
        "id": "b-use-data",
        "text": "[THỬ NGHIỆM] Tôi cho phép dùng dữ liệu của tôi cho nghiên cứu.",
        "required": true
      }
    ]
  }
} satisfies z.input<typeof FormsRes>;
