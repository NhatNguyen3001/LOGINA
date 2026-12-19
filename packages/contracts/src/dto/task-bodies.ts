import { z } from 'zod';

/**
 * Public parts of the Q2 to Q5 task bodies (05-Backend-Schema section 5.6). These are typed and strict on
 * purpose: a loose `taskBody` would let `acceptedOrders`, `supportedReasons`, `slotFits` or `keywordPartitions` through.
 */

/**
 * A small numeric table lifted from the lesson, for a student to read (every field of lesson material is
 * optional: a release without it must still parse).
 */
export const LessonTable = z
  .object({
    caption: z.string(),
    columns: z.array(z.string()).min(2),
    rows: z.array(z.object({ label: z.string(), values: z.array(z.number().finite()) }).strict()).min(2).max(8),
    sourceRef: z.string(),
  })
  .strict();
export type LessonTable = z.infer<typeof LessonTable>;

export const Q1TaskBody = z.object({ material: z.object({ table: LessonTable }).strict().optional() }).strict();
export type Q1TaskBody = z.infer<typeof Q1TaskBody>;

export const Q2TaskBody = z
  .object({
    cards: z.array(
      z
        .object({
          cardId: z.string(),
          text: z.string(),
          /** A sentence quoted from the lesson, the key phrase inside it, and a question to ask of it. */
          sourceLine: z.string().optional(),
          keyPhrase: z.string().optional(),
          ask: z.string().optional(),
        })
        .strict(),
    ),
    basis: z.string(),
  })
  .strict();
export type Q2TaskBody = z.infer<typeof Q2TaskBody>;

export const Q3TaskBody = z
  .object({
    options: z.array(
      z
        .object({
          optionId: z.string(),
          text: z.string(),
          /** What this option gives, one to three short points. */
          gains: z.array(z.string()).min(1).max(3).optional(),
        })
        .strict(),
    ),
    /** What each option gives up, and the reasons a student can give for that cost. */
    tradeOffs: z.array(
      z
        .object({
          tradeOffId: z.string(),
          optionId: z.string(),
          text: z.string(),
          reasons: z.array(z.object({ reasonId: z.string(), text: z.string() }).strict()),
        })
        .strict(),
    ),
  })
  .strict();
export type Q3TaskBody = z.infer<typeof Q3TaskBody>;

export const Q4TaskBody = z
  .object({
    /** The argument, with a [slotId] token for each blank. */
    frame: z.string(),
    slots: z.array(z.object({ slotId: z.string(), label: z.string() }).strict()),
    /** One shared set, with more cards than blanks. */
    cards: z.array(z.object({ cardId: z.string(), text: z.string() }).strict()),
    /** Statements to check against the lesson, some in it and some not. */
    checks: z
      .array(z.object({ checkId: z.string(), text: z.string(), inLesson: z.boolean(), note: z.string() }).strict())
      .min(3)
      .max(6)
      .optional(),
  })
  .strict();
export type Q4TaskBody = z.infer<typeof Q4TaskBody>;

export const Q5TaskBody = z
  .object({
    instructions: z.string(),
    maxCharsPerField: z.literal(120),
    /** Short sentences from the source for the student to finish. */
    starters: z.array(z.object({ starterId: z.string(), text: z.string() }).strict()),
    /** Facts from the lesson the student can use. */
    facts: z.array(z.object({ factId: z.string(), text: z.string() }).strict()).min(3).max(8).optional(),
  })
  .strict();
export type Q5TaskBody = z.infer<typeof Q5TaskBody>;
