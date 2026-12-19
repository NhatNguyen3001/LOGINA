import type { ClientEvent, QualityFlag } from '@logina/contracts/study';
import { attemptMetrics, type AttemptTrace } from './metrics.js';
import { answerHash, inOrder, isAnswerAction, replayAnswer } from './replay.js';

export interface QualityInput {
  ended: boolean;
  /** Every stored client event of the session. */
  events: ClientEvent[];
  /** The highest sequence number reported or stored, per epoch. */
  marks: Record<string, number>;
  /** Events refused because a cap was reached. */
  rejectedCap: number;
  attempts: Array<{
    attemptId: string;
    outcome: string;
    /** Flags the server already stored on the attempt. */
    flags: QualityFlag[];
    trace: AttemptTrace;
    evaluated: boolean;
  }>;
  thresholds: { clockDriftMs: number; anomalyFastMs: number };
}

export interface AttemptQuality {
  attempt: QualityFlag[];
  initial: QualityFlag[];
  reconsideration: QualityFlag[];
  evaluation: QualityFlag[];
}

type Phase = 'INITIAL' | 'RECONSIDERATION' | 'EVALUATION';
const PHASES: readonly string[] = ['INITIAL', 'RECONSIDERATION', 'EVALUATION'];

/** CONTRACTS section 5. Flags only: nothing is ever dropped because of them. */
export function sessionQuality(input: QualityInput): { session: QualityFlag[]; attempts: Map<string, AttemptQuality> } {
  const session = new Set<QualityFlag>();
  const found = new Map<string, Set<QualityFlag>>();
  const mark = (attemptId: string, phase: string, flag: QualityFlag) => {
    const key = `${attemptId}/${phase}`;
    found.set(key, (found.get(key) ?? new Set()).add(flag));
  };
  /** A session-wide trace problem also makes the phases beside it partial. */
  const touch = (event: ClientEvent | undefined, flag: QualityFlag = 'PARTIAL_TRACE') => {
    if (event?.attemptId && PHASES.includes(event.phase)) mark(event.attemptId, event.phase, flag);
  };
  const events = inOrder(input.events);

  const epochs = new Set([...events.map((e) => e.sequenceEpochId), ...Object.keys(input.marks)]);
  if (epochs.size > 1) session.add('STORAGE_FAILURE');
  for (const epoch of epochs) {
    const bySequence = new Map<number, ClientEvent>();
    for (const event of events.filter((e) => e.sequenceEpochId === epoch)) {
      const other = bySequence.get(event.sequenceNumber);
      if (other && other.eventId !== event.eventId) {
        session.add('SEQUENCE_CONFLICT');
        touch(other);
        touch(event);
      }
      bySequence.set(event.sequenceNumber, event);
    }
    const present = [...bySequence.keys()].sort((a, b) => a - b);
    // Gaps are found between neighbours: a reported mark is a participant's number, too big to count up to.
    const ofAttempt = present.map((n) => bySequence.get(n)!).map((e) => (e.attemptId === null ? undefined : e));
    const before = [...ofAttempt];
    const after = [...ofAttempt];
    for (let i = 1; i < present.length; i++) before[i] ??= before[i - 1];
    for (let i = present.length - 2; i >= 0; i--) after[i] ??= after[i + 1];
    let previous = 0;
    present.forEach((n, i) => {
      if (n > previous + 1) {
        session.add('SEQUENCE_GAP');
        touch(before[i - 1]);
        touch(after[i]);
      }
      previous = Math.max(previous, n);
    });
    if ((input.marks[epoch] ?? 0) > previous) {
      session.add('SEQUENCE_GAP');
      touch(before.at(-1));
    }
  }

  const lastInSegment = new Map<string, ClientEvent>();
  for (const event of events) {
    const before = lastInSegment.get(event.clockSegmentId);
    lastInSegment.set(event.clockSegmentId, event);
    if (!before) continue;
    const elapsed = event.elapsedMs - before.elapsedMs;
    const wall = Date.parse(event.clientTimestamp) - Date.parse(before.clientTimestamp);
    if (elapsed < 0 || Math.abs(elapsed - wall) > input.thresholds.clockDriftMs) touch(event, 'CLOCK_DISCONTINUITY');
  }

  for (const event of events) {
    if (event.eventType !== 'TRACE_GAP_REPORTED') continue;
    const { reason } = event.payload;
    if (reason === 'QUEUE_OVERFLOW') session.add('QUEUE_OVERFLOW');
    if (reason === 'STORAGE_UNAVAILABLE' || reason === 'STORAGE_WRITE_FAILED') session.add('STORAGE_FAILURE');
  }
  if (input.rejectedCap > 0) session.add('EVENT_CAP_REACHED');

  const attempts = new Map<string, AttemptQuality>();
  for (const { attemptId, flags, trace, evaluated } of input.attempts) {
    const of = (phase: Phase) => trace.events.filter((e) => e.phase === phase);
    const has = (phase: Phase, type: ClientEvent['eventType']) => of(phase).some((e) => e.eventType === type);
    const replayed = (phase: Phase, start: AttemptTrace['initial'], commit: NonNullable<AttemptTrace['initial']>) =>
      answerHash(replayAnswer(trace.type, start?.answer ?? null, of(phase))) === answerHash(commit.answer);

    if (trace.lock && !has('INITIAL', 'TASK_DISPLAYED')) mark(attemptId, 'INITIAL', 'MISSING_DISPLAY');
    if (trace.lock && !of('INITIAL').some(isAnswerAction)) mark(attemptId, 'INITIAL', 'MISSING_EVENT');
    if (trace.initial && !replayed('INITIAL', null, trace.initial)) mark(attemptId, 'INITIAL', 'STATE_MISMATCH');
    if (trace.delivered && !has('RECONSIDERATION', 'CHALLENGE_DISPLAYED')) mark(attemptId, 'RECONSIDERATION', 'MISSING_DISPLAY');
    if (trace.final && !replayed('RECONSIDERATION', trace.initial, trace.final)) mark(attemptId, 'RECONSIDERATION', 'STATE_MISMATCH');
    if (evaluated && !has('EVALUATION', 'EVALUATION_DISPLAYED')) mark(attemptId, 'EVALUATION', 'MISSING_DISPLAY');

    const phaseFlags = (phase: Phase): QualityFlag[] => {
      const marked = found.get(`${attemptId}/${phase}`);
      return marked ? [...marked.add('PARTIAL_TRACE')].sort() : [];
    };
    attempts.set(attemptId, {
      attempt: [...flags],
      initial: phaseFlags('INITIAL'),
      reconsideration: phaseFlags('RECONSIDERATION'),
      evaluation: phaseFlags('EVALUATION'),
    });
  }

  if (input.ended) {
    const commits = input.attempts
      .flatMap(({ trace }) => attemptMetrics(trace).metrics.initial_commit_ms.value ?? [])
      .sort((a, b) => a - b);
    const middle = commits.length / 2;
    if (commits.length > 0 && (commits[Math.floor(middle)]! + commits[Math.ceil(middle) - 1]!) / 2 < input.thresholds.anomalyFastMs) {
      session.add('ANOMALY_FAST');
    }
    const reached = input.attempts.filter((a) => a.outcome !== 'NOT_REACHED');
    if (reached.length > 0 && reached.every((a) => a.outcome === 'SKIPPED')) session.add('ANOMALY_ALL_SKIPPED');
  }

  return { session: [...session], attempts };
}
