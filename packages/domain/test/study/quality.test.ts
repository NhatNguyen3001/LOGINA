import { describe, expect, it } from 'vitest';
import { replayAnswer } from '../../src/study/replay.js';
import { sessionQuality, type QualityInput } from '../../src/study/quality.js';
import { golden, GOLDEN, traceOf } from './golden-trace.js';

const thresholds = { clockDriftMs: 2000, anomalyFastMs: 3000 };

/** A one-attempt session holding a golden trace. */
function session(name: string): QualityInput {
  const trace = traceOf(golden(name));
  const last = Math.max(...trace.events.map((e) => e.sequenceNumber));
  return {
    ended: true,
    events: trace.events,
    marks: { [trace.events[0]!.sequenceEpochId]: last },
    rejectedCap: 0,
    attempts: [{ attemptId: golden(name).attemptId, outcome: 'COMPLETED', flags: [], trace, evaluated: false }],
    thresholds,
  };
}
const main = () => session('q1-main');
const flagsOf = (input: QualityInput) => {
  const result = sessionQuality(input);
  const attempt = result.attempts.get(input.attempts[0]!.attemptId)!;
  return { session: result.session.sort(), initial: attempt.initial.sort(), reconsideration: attempt.reconsideration.sort() };
};
const without = (input: QualityInput, drop: (e: QualityInput['events'][number]) => boolean): QualityInput => {
  const events = input.events.filter((e) => !drop(e));
  return { ...input, events, attempts: input.attempts.map((a) => ({ ...a, trace: { ...a.trace, events } })) };
};
const change = (input: QualityInput, sequence: number, fields: Record<string, unknown>): QualityInput => {
  const events = input.events.map((e) => (e.sequenceNumber === sequence ? ({ ...e, ...fields } as typeof e) : e));
  return { ...input, events, attempts: input.attempts.map((a) => ({ ...a, trace: { ...a.trace, events } })) };
};

describe('replay', () => {
  it.each(GOLDEN)('B-10.2 replay of %s equals its committed answers', (name) => {
    const file = golden(name);
    const actions = (phase: string) => file.events.filter((e) => e.phase === phase);
    expect(replayAnswer(file.initialAnswer.type, null, actions('INITIAL'))).toEqual(file.initialAnswer);
    if (file.finalAnswer) expect(replayAnswer(file.finalAnswer.type, file.initialAnswer, actions('RECONSIDERATION'))).toEqual(file.finalAnswer);
  });

  it('B-10.2 a tampered event gives STATE_MISMATCH', () => {
    const tampered = change(main(), 6, { payload: { previousOptionId: 'thang-6', optionId: 'thang-7' } });
    expect(flagsOf(tampered)).toEqual({ session: [], initial: ['PARTIAL_TRACE', 'STATE_MISMATCH'], reconsideration: [] });
  });
});

describe('quality flags', () => {
  it.each(GOLDEN)('B-10.3 no flag fires on %s', (name) => {
    expect(flagsOf(session(name))).toEqual({ session: [], initial: [], reconsideration: [] });
  });

  it('B-10.3 a gap marks the phases beside it, and a gap after the last event too', () => {
    const inside = without(main(), (e) => e.sequenceNumber === 3);
    expect(flagsOf(inside)).toMatchObject({ session: ['SEQUENCE_GAP'], reconsideration: [] });
    expect(flagsOf(inside).initial).toContain('PARTIAL_TRACE');
    const tail = main();
    tail.marks = { [tail.events[0]!.sequenceEpochId]: 15 };
    expect(flagsOf(tail)).toEqual({ session: ['SEQUENCE_GAP'], initial: [], reconsideration: ['PARTIAL_TRACE'] });
  });

  it('B-10.3 two events on one sequence number', () => {
    const input = change(main(), 12, { sequenceNumber: 11 });
    expect(flagsOf(input).session).toContain('SEQUENCE_CONFLICT');
  });

  it('B-10.3 missing displays and a commit without any answer action', () => {
    const noDisplay = without(main(), (e) => e.eventType === 'CHALLENGE_DISPLAYED');
    expect(flagsOf(noDisplay).reconsideration).toEqual(['MISSING_DISPLAY', 'PARTIAL_TRACE']);
    const noActions = without(main(), (e) => e.phase === 'INITIAL' && e.eventType === 'ANSWER_SELECTED');
    expect(flagsOf(noActions).initial).toEqual(['MISSING_EVENT', 'PARTIAL_TRACE', 'STATE_MISMATCH']);
    const evaluated = main();
    evaluated.attempts[0]!.evaluated = true;
    expect(flagsOf(evaluated).reconsideration).toEqual([]);
    expect(sessionQuality(evaluated).attempts.get(evaluated.attempts[0]!.attemptId)!.evaluation).toEqual(['MISSING_DISPLAY', 'PARTIAL_TRACE']);
  });

  it('B-10.3 a clock that runs backwards or drifts from the wall clock', () => {
    expect(flagsOf(change(main(), 4, { elapsedMs: 100 })).initial).toContain('CLOCK_DISCONTINUITY');
    expect(flagsOf(change(main(), 4, { clientTimestamp: '2026-12-14T08:05:00.000Z' })).initial).toContain('CLOCK_DISCONTINUITY');
  });

  it('B-10.3 reported losses, a new epoch and a reached cap', () => {
    const report = (reason: string) => {
      const input = main();
      const base = input.events[0]!;
      const gap = { ...base, eventId: 'gap', attemptId: null, phase: 'SESSION', sequenceNumber: 14, eventType: 'TRACE_GAP_REPORTED', elapsedMs: 40_000, clientTimestamp: '2026-12-14T08:00:40.000Z', payload: { reason, lostSequenceEpochId: base.sequenceEpochId, fromSequence: 1, toSequence: 1, droppedCount: 1 } } as never;
      return flagsOf({ ...input, events: [...input.events, gap], marks: { [base.sequenceEpochId]: 14 } }).session;
    };
    expect(report('QUEUE_OVERFLOW')).toEqual(['QUEUE_OVERFLOW']);
    expect(report('STORAGE_WRITE_FAILED')).toEqual(['STORAGE_FAILURE']);
    expect(report('PERMANENT_REJECT')).toEqual([]);
    const epochs = change(main(), 13, { sequenceEpochId: 'other', sequenceNumber: 1 });
    epochs.marks = { ...epochs.marks, other: 1 };
    epochs.marks[main().events[0]!.sequenceEpochId] = 12;
    expect(flagsOf(epochs).session).toEqual(['STORAGE_FAILURE']);
    expect(flagsOf({ ...main(), rejectedCap: 1 }).session).toEqual(['EVENT_CAP_REACHED']);
  });

  it('B-10.3 a reported storage loss and a new epoch make the phases beside them partial', () => {
    const input = main();
    const base = input.events[0]!;
    const report = (fromSequence: number, toSequence: number, elapsedMs: number) =>
      ({
        ...base, eventId: 'gap', attemptId: null, phase: 'SESSION', sequenceNumber: 14, eventType: 'TRACE_GAP_REPORTED', elapsedMs,
        clientTimestamp: new Date(Date.parse(base.clientTimestamp) + elapsedMs - base.elapsedMs).toISOString(),
        payload: { reason: 'STORAGE_WRITE_FAILED', lostSequenceEpochId: base.sequenceEpochId, fromSequence, toSequence, droppedCount: 2 },
      }) as never;
    const lost = flagsOf({ ...input, events: [...input.events, report(3, 4, 40_000)], marks: { [base.sequenceEpochId]: 14 } });
    expect(lost).toEqual({ session: ['STORAGE_FAILURE'], initial: ['PARTIAL_TRACE'], reconsideration: ['PARTIAL_TRACE'] });

    const epochs = change(main(), 13, { sequenceEpochId: 'other', sequenceNumber: 1 });
    epochs.marks = { [base.sequenceEpochId]: 12, other: 1 };
    expect(flagsOf(epochs)).toMatchObject({ initial: [], reconsideration: ['PARTIAL_TRACE'] });
  });

  it('B-10.3 an opened attempt without any stored event is partial, not a complete trace of nothing', () => {
    const input = main();
    const { trace } = input.attempts[0]!;
    const submit = trace.submit!;
    const time = { ...submit, elapsedMs: submit.elapsedMs + 5000, clientTimestamp: new Date(Date.parse(submit.clientTimestamp) + 5000).toISOString() };
    const lost = { ...trace, events: [], delivered: false, lock: null, submit: null, initial: null, final: null, skip: { time, phase: 'INITIAL' as const } };
    const unopened = { ...lost, opened: false, skip: null };
    const { attempts } = sessionQuality({
      ...input,
      attempts: [
        ...input.attempts,
        { attemptId: 'lost', outcome: 'SKIPPED', flags: [], trace: lost, evaluated: false },
        { attemptId: 'unopened', outcome: 'NOT_REACHED', flags: [], trace: unopened, evaluated: false },
      ],
    });
    expect(attempts.get('lost')!.initial).toEqual(['PARTIAL_TRACE']);
    expect(attempts.get('unopened')!.initial).toEqual([]);
  });

  it('B-10.3 a commit under an epoch without stored events makes its phase partial', () => {
    const input = main();
    const { trace } = input.attempts[0]!;
    const moved = { ...trace, submit: { ...trace.submit!, sequenceEpochId: 'other', lastAllocatedSequence: 0 } };
    expect(flagsOf({ ...input, attempts: [{ ...input.attempts[0]!, trace: moved }] })).toMatchObject({ initial: [], reconsideration: ['PARTIAL_TRACE'] });
  });

  it('B-10.3 a clock jump between the last answer and the lock belongs to the phase that was locked', () => {
    const input = main();
    const later = <T extends { clientTimestamp: string }>(time: T): T => ({ ...time, clientTimestamp: new Date(Date.parse(time.clientTimestamp) + 600_000).toISOString() });
    const events = input.events.map((e) => (e.phase === 'RECONSIDERATION' ? later(e) : e));
    const { trace } = input.attempts[0]!;
    const jumped = { ...trace, events, lock: later(trace.lock!), submit: later(trace.submit!) };
    expect(flagsOf({ ...input, events, attempts: [{ ...input.attempts[0]!, trace: jumped }] })).toEqual({
      session: [],
      initial: ['CLOCK_DISCONTINUITY', 'PARTIAL_TRACE'],
      reconsideration: [],
    });
  });

  it('B-10.3 anomalies: a very fast session and one where everything was skipped', () => {
    const fast = main();
    fast.thresholds = { ...thresholds, anomalyFastMs: 20_000 };
    expect(flagsOf(fast).session).toEqual(['ANOMALY_FAST']);
    expect(flagsOf({ ...fast, ended: false }).session).toEqual([]);
    const skipped = main();
    skipped.attempts[0]!.outcome = 'SKIPPED';
    expect(flagsOf(skipped).session).toEqual(['ANOMALY_ALL_SKIPPED']);
  });
});

describe('quality flags on hostile numbers', () => {
  it('B-10.3 a huge reported mark is a gap, found without walking up to it', () => {
    const input = main();
    input.marks = { [input.events[0]!.sequenceEpochId]: Number.MAX_SAFE_INTEGER };
    expect(flagsOf(input)).toEqual({ session: ['SEQUENCE_GAP'], initial: [], reconsideration: ['PARTIAL_TRACE'] });
  }, 5_000);
});
