// Generated from the starter kit (starter-kit/fixtures/conflict-409.json). Synthetic data only.
import type { z } from 'zod';
import type { StudyErrorBody } from '../../study/index.js';

export const conflict409 = {
  "code": "VERSION_CONFLICT",
  "message": "Session changed; reload it.",
  "retryable": false,
  "currentStateVersion": 8
} satisfies z.input<typeof StudyErrorBody>;
