import { readFileSync } from 'node:fs';
import type { Answer, ClientActionTime, ClientEvent } from '@logina/contracts/study';
import type { AttemptTrace } from '../../src/study/metrics.js';

export const GOLDEN = ['q1-main', 'q1-reload-before-challenge', 'q1-pause-in-reconsideration', 'q4-replace-swap', 'q5-flush-at-lock'];

/** The key's answer of each golden question, as far as its correctness transition needs. */
const CORRECT = false;

export interface GoldenFile {
  attemptId: string;
  assignmentId: string | null;
  events: ClientEvent[];
  actions: { lock: ClientActionTime; submit: ClientActionTime | null; pauses: Array<{ pause: ClientActionTime; resume: ClientActionTime }> };
  initialAnswer: Answer;
  finalAnswer: Answer | null;
  expected: { metrics: Record<string, unknown>; quality_flags: string[]; [name: string]: unknown };
}

export const golden = (name: string): GoldenFile =>
  JSON.parse(readFileSync(new URL(`golden/${name}.json`, import.meta.url), 'utf8')) as GoldenFile;

export function traceOf(file: GoldenFile): AttemptTrace & { assignmentId: string | null } {
  // Q1 and Q4 traces answer wrongly both times; the Q5 one is right and has no final answer.
  const correct = file.initialAnswer.type === 'Q5' ? true : CORRECT;
  return {
    assignmentId: file.assignmentId,
    type: file.initialAnswer.type,
    opened: true,
    delivered: file.assignmentId !== null,
    events: file.events,
    lock: file.actions.lock,
    submit: file.actions.submit,
    skip: null,
    evaluation: null,
    pauses: file.actions.pauses,
    initial: { answer: file.initialAnswer, correct },
    final: file.finalAnswer && { answer: file.finalAnswer, correct },
    partial: { initial: false, reconsideration: false },
    discontinuity: { initial: false, reconsideration: false, evaluation: false },
  };
}
