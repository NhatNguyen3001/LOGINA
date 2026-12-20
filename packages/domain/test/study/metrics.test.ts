import { describe, expect, it } from 'vitest';
import { attemptMetrics } from '../../src/study/metrics.js';
import { golden, GOLDEN, traceOf } from './golden-trace.js';

describe('metrics', () => {
  it.each(GOLDEN)('B-10.1 %s gives exactly its expected counts, metrics, statuses and active values', (name) => {
    const file = golden(name);
    const { metrics, ...counts } = attemptMetrics(traceOf(file));
    const { metrics: expected, quality_flags: _, ...expectedCounts } = file.expected;
    expect(counts).toEqual(expectedCounts);
    const { evaluation_ms: evaluation, ...rest } = metrics;
    expect(rest).toEqual(expected);
    expect(evaluation).toEqual({ value: null, status: 'NOT_APPLICABLE', active: null });
  });

  const main = () => traceOf(golden('q1-main'));
  const statusOf = (trace: ReturnType<typeof main>, name: keyof ReturnType<typeof attemptMetrics>['metrics']) => attemptMetrics(trace).metrics[name];

  it('B-10.1 a partial phase has no counts, and a backwards clock no value', () => {
    const partial = attemptMetrics({ ...main(), partial: { initial: true, reconsideration: false } });
    expect([partial.initial_selection_count, partial.initial_revision_count, partial.final_revision_count]).toEqual([null, null, 4]);
    expect(statusOf({ ...main(), discontinuity: { initial: true, reconsideration: false, evaluation: false } }, 'initial_commit_ms')).toEqual({
      value: null,
      status: 'CLOCK_DISCONTINUITY',
      active: null,
    });
    const trace = main();
    expect(statusOf({ ...trace, lock: { ...trace.lock!, elapsedMs: 10 } }, 'initial_commit_ms').status).toBe('NEGATIVE_INTERVAL');
  });

  it('B-10.1 missing boundaries, no revision, skips and evaluations', () => {
    const trace = main();
    const noActions = { ...trace, events: trace.events.filter((e) => e.eventType !== 'ANSWER_SELECTED') };
    expect(statusOf(noActions, 'initial_first_action_ms').status).toBe('MISSING_BOUNDARY');
    expect(statusOf(noActions, 'first_revision_ms').status).toBe('NO_REVISION');
    expect(statusOf(noActions, 'last_revision_to_submit_ms').status).toBe('NO_REVISION');
    // With events missing, no stored revision is not the same as no revision.
    const partial = { ...noActions, partial: { initial: false, reconsideration: true } };
    expect(statusOf(partial, 'first_revision_ms').status).toBe('MISSING_BOUNDARY');
    expect(statusOf({ ...trace, events: trace.events.filter((e) => e.eventType !== 'CHALLENGE_DISPLAYED') }, 'challenge_wait_ms').status).toBe(
      'MISSING_BOUNDARY',
    );
    const skipped = { ...trace, submit: null, final: null, skip: { time: trace.submit!, phase: 'RECONSIDERATION' as const } };
    expect(statusOf(skipped, 'skip_ms')).toEqual({ value: 11_500, status: 'MEASURED', active: 11_500 });
    expect(statusOf(skipped, 'lock_to_final_ms').status).toBe('NOT_APPLICABLE');
    const shown = { ...trace.events[0]!, eventType: 'EVALUATION_DISPLAYED', phase: 'EVALUATION', elapsedMs: 31_000, clientTimestamp: '2026-12-14T08:00:31.000Z', payload: { assignmentId: trace.assignmentId!, displayOrdinal: 1 } } as never;
    const evaluated = { ...trace, events: [...trace.events, shown], evaluation: { ...trace.submit!, elapsedMs: 35_000, clientTimestamp: '2026-12-14T08:00:35.000Z' } };
    expect(statusOf(evaluated, 'evaluation_ms')).toEqual({ value: 4000, status: 'MEASURED', active: 4000 });
  });

  it('B-10.1 a pause that crosses a boundary makes the active value null', () => {
    const trace = main();
    const at = (elapsedMs: number, second: string) => ({ ...trace.lock!, elapsedMs, clientTimestamp: `2026-12-14T08:00:${second}.000Z` });
    const paused = { ...trace, pauses: [{ pause: at(15_000, '15'), resume: at(17_000, '17') }] };
    expect(statusOf(paused, 'initial_commit_ms')).toEqual({ value: 15_000, status: 'MEASURED', active: null });
    expect(statusOf(paused, 'initial_first_action_ms').active).toBe(3000);
  });
});
