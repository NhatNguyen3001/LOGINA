import { z } from 'zod';

/** Right or wrong at the start, then right or wrong at the end of one answer. */
export const Outcome = z.enum(['RIGHT_RIGHT', 'WRONG_RIGHT', 'RIGHT_WRONG', 'WRONG_WRONG']);
export type Outcome = z.infer<typeof Outcome>;

/** One judged answer: right or wrong, with a reason the page can translate. */
export const Verdict = z
  .object({
    right: z.boolean(),
    reasonKey: z.string(),
    reasonParams: z.record(z.string(), z.string()).optional(),
  })
  .strict();
export type Verdict = z.infer<typeof Verdict>;

export const ConfidenceFlag = z.enum(['CONFIDENT_NEEDS_HELP', 'UNSURE_DOING_WELL']);
export type ConfidenceFlag = z.infer<typeof ConfidenceFlag>;

/** The three fields a judged answer carries. Spread into a DTO object. */
export const Judged = { outcome: Outcome, initialVerdict: Verdict, finalVerdict: Verdict };
