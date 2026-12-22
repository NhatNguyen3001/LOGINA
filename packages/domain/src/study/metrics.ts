import type { Answer, ClientActionTime, ClientEvent, MetricStatus } from '@logina/contracts/study';
import { answerHash, inOrder, isAnswerAction } from './replay.js';

export type AnswerPhase = 'INITIAL' | 'RECONSIDERATION';
export type CorrectnessTransition = 'C_TO_C' | 'C_TO_I' | 'I_TO_C' | 'I_TO_I';

/** Everything the metrics of one attempt are computed from: its stored client events and the server's commits. */
export interface AttemptTrace {
  type: Answer['type'];
  opened: boolean;
  /** A challenge reached the server's delivery record. */
  delivered: boolean;
  events: ClientEvent[];
  lock: ClientActionTime | null;
  submit: ClientActionTime | null;
  skip: { time: ClientActionTime; phase: AnswerPhase } | null;
  evaluation: ClientActionTime | null;
  pauses: Array<{ pause: ClientActionTime; resume: ClientActionTime }>;
  initial: { answer: Answer; correct: boolean } | null;
  final: { answer: Answer; correct: boolean } | null;
  partial: { initial: boolean; reconsideration: boolean };
  discontinuity: { initial: boolean; reconsideration: boolean; evaluation: boolean };
}

export interface Metric {
  value: number | null;
  status: MetricStatus;
  /** The value without the pauses inside it; null when a pause cannot be subtracted. */
  active: number | null;
}

type At = Pick<ClientActionTime, 'clockSegmentId' | 'elapsedMs'>;
const without = (status: MetricStatus): Metric => ({ value: null, status, active: null });

function activeValue(from: At, to: At, pauses: AttemptTrace['pauses']): number | null {
  let paused = 0;
  for (const { pause, resume } of pauses) {
    const sameSegment = pause.clockSegmentId === from.clockSegmentId;
    if (sameSegment && resume.clockSegmentId === from.clockSegmentId) {
      if (resume.elapsedMs <= from.elapsedMs || pause.elapsedMs >= to.elapsedMs) continue;
      if (pause.elapsedMs < from.elapsedMs || resume.elapsedMs > to.elapsedMs) return null;
      paused += resume.elapsedMs - pause.elapsedMs;
    } else if (sameSegment && pause.elapsedMs > from.elapsedMs && pause.elapsedMs < to.elapsedMs) {
      return null;
    }
  }
  return to.elapsedMs - from.elapsedMs - paused;
}

/** CONTRACTS section 6 and BUSINESS-LOGIC section 8. */
export function attemptMetrics(trace: AttemptTrace) {
  const events = inOrder(trace.events);
  const phase = (name: AnswerPhase) => events.filter((e) => e.phase === name);
  const initial = phase('INITIAL');
  const reconsideration = phase('RECONSIDERATION');
  const initialActions = initial.filter(isAnswerAction);
  const finalActions = reconsideration.filter(isAnswerAction);

  const display = (type: 'TASK_DISPLAYED' | 'CHALLENGE_DISPLAYED' | 'EVALUATION_DISPLAYED'): At | undefined =>
    events
      .filter((e) => e.eventType === type)
      .sort((a, b) => (a.payload as { displayOrdinal: number }).displayOrdinal - (b.payload as { displayOrdinal: number }).displayOrdinal)[0];
  const task = display('TASK_DISPLAYED');
  const challenge = display('CHALLENGE_DISPLAYED');
  const { lock, submit, skip, evaluation, delivered, opened } = trace;

  const jumped = (...phases: Array<AnswerPhase | 'EVALUATION'>) =>
    phases.some((p) => trace.discontinuity[p === 'INITIAL' ? 'initial' : p === 'RECONSIDERATION' ? 'reconsideration' : 'evaluation']);
  /** `applies` says whether the interval exists for this attempt at all. */
  const interval = (applies: boolean, from: At | null | undefined, to: At | null | undefined, ...phases: Array<AnswerPhase | 'EVALUATION'>): Metric => {
    if (!applies) return without('NOT_APPLICABLE');
    if (!from || !to) return without('MISSING_BOUNDARY');
    if (from.clockSegmentId !== to.clockSegmentId) return without('CROSS_SEGMENT');
    if (jumped(...phases)) return without('CLOCK_DISCONTINUITY');
    const value = to.elapsedMs - from.elapsedMs;
    if (value < 0) return without('NEGATIVE_INTERVAL');
    return { value, status: 'MEASURED', active: activeValue(from, to, trace.pauses) };
  };
  /** An interval that ends or starts at a revision. With events missing, none stored does not mean none happened. */
  const revised = (applies: boolean, metric: () => Metric) =>
    applies && finalActions.length === 0 && !trace.partial.reconsideration ? without('NO_REVISION') : metric();

  const metrics = {
    initial_first_action_ms: interval(opened, task, initialActions[0], 'INITIAL'),
    initial_last_action_ms: interval(opened, task, initialActions.at(-1), 'INITIAL'),
    initial_commit_ms: interval(lock !== null, task, lock, 'INITIAL'),
    initial_last_to_lock_ms: interval(lock !== null, initialActions.at(-1), lock, 'INITIAL'),
    challenge_wait_ms: interval(delivered, lock, challenge, 'INITIAL', 'RECONSIDERATION'),
    lock_to_final_ms: interval(delivered && submit !== null, lock, submit, 'INITIAL', 'RECONSIDERATION'),
    reconsideration_ms: interval(delivered && submit !== null, challenge, submit, 'RECONSIDERATION'),
    first_revision_ms: revised(delivered, () => interval(delivered, challenge, finalActions[0], 'RECONSIDERATION')),
    last_revision_ms: revised(delivered, () => interval(delivered, challenge, finalActions.at(-1), 'RECONSIDERATION')),
    lock_to_last_revision_ms: revised(delivered, () => interval(delivered, lock, finalActions.at(-1), 'INITIAL', 'RECONSIDERATION')),
    last_revision_to_submit_ms: revised(delivered && submit !== null, () =>
      interval(delivered && submit !== null, finalActions.at(-1), submit, 'RECONSIDERATION'),
    ),
    evaluation_ms: interval(evaluation !== null, display('EVALUATION_DISPLAYED'), evaluation, 'EVALUATION'),
    skip_ms: skip ? interval(true, skip.phase === 'INITIAL' ? task : challenge, skip.time, skip.phase) : without('NOT_APPLICABLE'),
  };

  const counted = (reached: boolean, partial: boolean, count: number) => (reached && !partial ? count : null);
  const confidenceChanges = (of: ClientEvent[]) => Math.max(0, of.filter((e) => e.eventType === 'CONFIDENCE_SELECTED').length - 1);
  const revises = (e: ClientEvent) => {
    switch (e.eventType) {
      case 'ANSWER_SELECTED':
        return e.payload.previousOptionId !== null;
      case 'BLANK_UPDATED':
        return e.payload.previousValue !== '';
      case 'BLANK_CLEARED':
        return true;
      case 'CARD_PLACED':
      case 'CARD_REMOVED':
      case 'CARD_MOVED':
      case 'CARD_REPLACED':
      case 'CARDS_SWAPPED':
        return e.payload.fromSlotId !== null || e.payload.affectedCardIds.length > 0;
      default:
        return false;
    }
  };
  const transition = (): CorrectnessTransition | null => {
    if (!trace.initial || !trace.final) return null;
    const letter = (correct: boolean) => (correct ? 'C' : 'I');
    return `${letter(trace.initial.correct)}_TO_${letter(trace.final.correct)}`;
  };

  const { partial } = trace;
  return {
    initial_selection_count: counted(opened, partial.initial, initialActions.length),
    initial_revision_count: counted(opened, partial.initial, initialActions.filter(revises).length),
    final_revision_count: counted(delivered, partial.reconsideration, finalActions.length),
    initial_confidence_change_count: counted(opened, partial.initial, confidenceChanges(initial)),
    final_confidence_change_count: counted(delivered, partial.reconsideration, confidenceChanges(reconsideration)),
    answer_changed: trace.initial && trace.final ? answerHash(trace.initial.answer) !== answerHash(trace.final.answer) : null,
    correctness_transition: transition(),
    metrics,
  };
}
