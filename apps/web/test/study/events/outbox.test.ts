import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { ClientEvent, type ClientActionTime } from '@logina/contracts/study';
import { createFakeStudyApi } from '@/features/study/api/fake';
import { EditBursts } from '@/features/study/events/bursts';
import type { ClockTime } from '@/features/study/events/clock';
import { openStudyOutbox, StudyOutbox } from '@/features/study/events/outbox';
import { applyQ4 } from '@/features/study/task/q4-actions';

const attempt = 'sat_01JFSYNTHET1C0000000000001';
const assignment = 'sca_01JFSYNTHET1C0000000000001';
const segment = '00000000-0000-4000-8000-000000000901';
const nextSegment = '00000000-0000-4000-8000-000000000902';
function clock(elapsedMs: number, clockSegmentId = segment): ClockTime {
  const offset = clockSegmentId === nextSegment ? 20_000 : 0;
  return { clockSegmentId, elapsedMs, clientTimestamp: new Date(Date.UTC(2026, 11, 14, 8) + offset + elapsedMs).toISOString() };
}

function setup(capacity?: number) {
  const db = openStudyOutbox(crypto.randomUUID());
  const make = () => new StudyOutbox('session', () => db, capacity);
  return { db, make, outbox: make() };
}

const displayed = (outbox: StudyOutbox, time: ClockTime, evidenceLoadMs = 40, attemptId = attempt) =>
  outbox.emit({ attemptId, phase: 'INITIAL', eventType: 'TASK_DISPLAYED', payload: { displayOrdinal: 1, evidenceLoadMs, assetsFailed: 0 } }, time, true);
const challenge = (outbox: StudyOutbox, time: ClockTime, attemptId = attempt, assignmentId = assignment) =>
  outbox.emit({ attemptId, phase: 'RECONSIDERATION', eventType: 'CHALLENGE_DISPLAYED', payload: { assignmentId, displayOrdinal: 1 } }, time, true);

function golden(name: string) {
  const raw = JSON.parse(readFileSync('../../packages/domain/test/study/golden/' + name + '.json', 'utf8'));
  return { ...raw, events: ClientEvent.array().parse(raw.events) } as {
    events: ClientEvent[]; attemptId: string; assignmentId: string;
    actions: { lock: ClientActionTime; submit: ClientActionTime | null; pauses: { pause: ClientActionTime; resume: ClientActionTime }[] };
    expected: { metrics: Record<string, { value: number | null; status: string; active: number | null }> };
  };
}
function compare(events: ClientEvent[], expected: ClientEvent[]) {
  const observable = ({ eventId, sequenceEpochId, ...event }: ClientEvent) => {
    expect(eventId).toBeTruthy();
    expect(sequenceEpochId).toBeTruthy();
    return event;
  };
  expect(events.map(observable)).toEqual(expected.map(observable));
}

it.each(['q1-main', 'q1-reload-before-challenge', 'q1-pause-in-reconsideration'])('F-07.1 F-07.4 follows the unchanged %s trace', async (trace) => {
  const expected = golden(trace);
  const { make, db } = setup();
  let outbox = make();
  await displayed(outbox, clock(1000));
  expect(await displayed(outbox, clock(1100))).toBeUndefined();
  outbox = make();
  expect(await displayed(outbox, clock(2000))).toBeUndefined();
  async function select(options: [string, number][], phase: 'INITIAL' | 'RECONSIDERATION', previous: string | null, clockId = segment) {
    for (const [optionId, time] of options) {
      await outbox.emit({ eventType: 'ANSWER_SELECTED', attemptId: attempt, phase, payload: { previousOptionId: previous, optionId } }, clock(time, clockId));
      previous = optionId;
    }
  }
  await select([['thang-6', 4000], ['thang-7', 6000], ['thang-8', 9000], ['thang-6', 10000], ['thang-8', 13000]], 'INITIAL', null);
  await outbox.emit({ eventType: 'CONFIDENCE_SELECTED', phase: 'INITIAL', attemptId: attempt, payload: { previousValue: null, value: 4 } }, clock(14000));
  const lock = await outbox.highWater(clock(16000));
  expect(lock).toMatchObject({ lastAllocatedSequence: expected.actions.lock.lastAllocatedSequence });
  const reload = trace === 'q1-reload-before-challenge';
  const pause = trace === 'q1-pause-in-reconsideration';
  if (reload) outbox = make();
  const clockId = reload ? nextSegment : segment;
  const seenAt = reload ? 500 : 18500;
  const first = await challenge(outbox, clock(seenAt, clockId));
  expect(first).toMatchObject({ eventType: 'CHALLENGE_DISPLAYED', sequenceNumber: 8, payload: { displayOrdinal: 1 } });
  if (pause) {
    expect(await outbox.highWater(clock(19500))).toMatchObject({ lastAllocatedSequence: 8 });
    outbox = make();
    expect(await outbox.highWater(clock(20500))).toMatchObject({ lastAllocatedSequence: 8 });
  }
  expect(await challenge(outbox, clock(seenAt + 2200, clockId))).toBeUndefined();
  await select(reload ? [['thang-7', 3000], ['thang-8', 5000], ['thang-6', 6000], ['thang-8', 8000]]
    : [['thang-7', 21000], ['thang-8', 23000], ['thang-6', 24000], ['thang-8', 26000]], 'RECONSIDERATION', 'thang-8', clockId);
  await outbox.emit({ eventType: 'CONFIDENCE_SELECTED', phase: 'RECONSIDERATION', attemptId: attempt, payload: { previousValue: null, value: 2 } }, clock(reload ? 9000 : 27000, clockId));
  const result = await outbox.prepare(attempt, clock(reload ? 12000 : 30000, clockId));
  compare(result.pendingEvents, expected.events);
  expect(result.actionTime).toMatchObject({ clockSegmentId: expected.actions.submit!.clockSegmentId, elapsedMs: expected.actions.submit!.elapsedMs, lastAllocatedSequence: expected.actions.submit!.lastAllocatedSequence });
  function elapsed(from: ClockTime, to: ClockTime) {
    if (from.clockSegmentId !== to.clockSegmentId) return { value: null, status: 'CROSS_SEGMENT', active: null };
    const value = to.elapsedMs - from.elapsedMs;
    const paused = expected.actions.pauses.reduce((duration, interval) => {
      const within = interval.pause.clockSegmentId === from.clockSegmentId && interval.resume.clockSegmentId === to.clockSegmentId
        && from.elapsedMs <= interval.pause.elapsedMs && interval.resume.elapsedMs <= to.elapsedMs;
      return within ? duration + interval.resume.elapsedMs - interval.pause.elapsedMs : duration;
    }, 0);
    return { value, status: 'MEASURED', active: value - paused };
  }
  const initial = result.pendingEvents.filter((event) => event.phase === 'INITIAL' && event.eventType === 'ANSWER_SELECTED');
  const revised = result.pendingEvents.filter((event) => event.phase === 'RECONSIDERATION' && event.eventType === 'ANSWER_SELECTED');
  const initialDisplay = result.pendingEvents[0]!;
  expect({
    initial_first_action_ms: elapsed(initialDisplay, initial[0]!),
    initial_last_action_ms: elapsed(initialDisplay, initial.at(-1)!),
    initial_commit_ms: elapsed(initialDisplay, lock),
    initial_last_to_lock_ms: elapsed(initial.at(-1)!, lock),
    challenge_wait_ms: elapsed(lock, first!),
    lock_to_final_ms: elapsed(lock, result.actionTime),
    reconsideration_ms: elapsed(first!, result.actionTime),
    first_revision_ms: elapsed(first!, revised[0]!),
    last_revision_ms: elapsed(first!, revised.at(-1)!),
    lock_to_last_revision_ms: elapsed(lock, revised.at(-1)!),
    last_revision_to_submit_ms: elapsed(revised.at(-1)!, result.actionTime),
    skip_ms: { value: null, status: 'NOT_APPLICABLE', active: null },
  }).toEqual(expected.expected.metrics);
  (await db).close();
});

it('F-07.4 evaluation display is recorded once, even when its first mount follows a reload', async () => {
  const { outbox, make, db } = setup();
  await displayed(outbox, clock(1000));
  const evaluation = {
    eventType: 'EVALUATION_DISPLAYED', phase: 'EVALUATION', attemptId: attempt,
    payload: { assignmentId: assignment, displayOrdinal: 1 },
  } as const;
  expect(await make().emit(evaluation, clock(1000, nextSegment), true)).toMatchObject({ sequenceNumber: 2, payload: { displayOrdinal: 1 } });
  expect(await make().emit(evaluation, clock(2000, nextSegment), true)).toBeUndefined();
  (await db).close();
});

it('F-07.2 records the Q4 replace and swap trace with the actual gesture reducer', async () => {
  const expected = golden('q4-replace-swap');
  const { outbox, db } = setup();
  let placements: Record<string, string | null> = { 'buoc-1': null, 'buoc-2': null, 'buoc-3': null, 'buoc-4': null };
  async function gesture(cardId: string, toSlotId: string | null, time: number, phase: 'INITIAL' | 'RECONSIDERATION') {
    const change = applyQ4(placements, { cardId, toSlotId })!;
    placements = change.payload.stateAfter;
    await outbox.emit({ ...change, attemptId: expected.attemptId, phase }, clock(time));
  }
  await displayed(outbox, clock(1000), 0, expected.attemptId);
  await gesture('thu-gom', 'buoc-1', 3000, 'INITIAL');
  await gesture('phan-loai', 'buoc-2', 4000, 'INITIAL');
  await gesture('lam-sach', 'buoc-3', 5000, 'INITIAL');
  await gesture('dot-bo', 'buoc-4', 6000, 'INITIAL');
  await gesture('tai-che', 'buoc-4', 8000, 'INITIAL');
  await gesture('thu-gom', 'buoc-2', 9000, 'INITIAL');
  await outbox.emit({ eventType: 'CONFIDENCE_SELECTED', phase: 'INITIAL', attemptId: expected.attemptId, payload: { previousValue: null, value: 3 } }, clock(10000));
  await challenge(outbox, clock(13000), expected.attemptId, expected.assignmentId);
  await gesture('lam-sach', null, 15000, 'RECONSIDERATION');
  await gesture('dot-bo', 'buoc-3', 17000, 'RECONSIDERATION');
  await outbox.emit({ eventType: 'CONFIDENCE_SELECTED', phase: 'RECONSIDERATION', attemptId: expected.attemptId, payload: { previousValue: null, value: 3 } }, clock(18000));
  compare((await outbox.prepare(expected.attemptId, clock(20000))).pendingEvents, expected.events);
  (await db).close();
});

it('F-07.3 F-07.8 flushes the last input timestamp, keeps zero elapsed, and stores only explanation lengths', async () => {
  const expected = golden('q5-flush-at-lock');
  const { outbox, db } = setup();
  await displayed(outbox, clock(1000), 0, expected.attemptId);
  await outbox.emit({ eventType: 'CONFIDENCE_SELECTED', phase: 'INITIAL', attemptId: expected.attemptId, payload: { previousValue: null, value: 3 } }, clock(2000));
  const burst = new EditBursts((blankId, previousValue, value, time) => {
    void outbox.emit({ eventType: 'BLANK_UPDATED', phase: 'INITIAL', attemptId: expected.attemptId, payload: { blankId, previousValue, value } }, time);
  });
  burst.record('thu-phu', '', 'Thành', clock(3000));
  burst.flushAll();
  burst.record('thu-phu', 'Thành', 'Thành M', clock(5000));
  burst.record('thu-phu', 'Thành M', 'Thành Mẫu', clock(6000));
  burst.flushAll();
  const result = await outbox.prepare(expected.attemptId, clock(6000));
  compare(result.pendingEvents, expected.events);
  expect(result.actionTime.elapsedMs - result.pendingEvents.at(-1)!.elapsedMs).toBe(0);
  const explanation = await outbox.emit({ eventType: 'EXPLANATION_UPDATED', phase: 'EVALUATION', attemptId: expected.attemptId, payload: { previousLength: 0, length: 'Riêng tư'.length } });
  expect(JSON.stringify(explanation)).not.toContain('Riêng tư');
  (await db).close();
});

it('F-07.5 detects missing metadata and starts a new epoch without replaying a recorded display', async () => {
  const { outbox, db } = setup();
  const first = await displayed(outbox, clock(1));
  await (await db).clear('meta');
  expect((await outbox.highWater({ ...clock(2), clientTimestamp: '2026-12-13T00:00:00.000Z' })).sequenceEpochId).not.toBe(first?.sequenceEpochId);
  expect(await displayed(outbox, clock(2))).toBeUndefined();
  const result = await outbox.prepare(attempt, clock(3));
  expect(result.actionTime.sequenceEpochId).not.toBe(first?.sequenceEpochId);
  expect(result.pendingEvents[0]?.eventId).toBe(first?.eventId);
  expect(result.pendingEvents.find(({ eventType }) => eventType === 'TRACE_GAP_REPORTED')).toMatchObject({
    sequenceNumber: 1, payload: { lostSequenceEpochId: first?.sequenceEpochId, reason: 'STORAGE_UNAVAILABLE' },
  });
  (await db).close();
});

it('F-07.6 excludes in-flight events from a batch and retains retryable event identities', async () => {
  const { outbox, make, db } = setup();
  const initial = await displayed(outbox, clock(1));
  const batch = await outbox.prepare(attempt, clock(2));
  const api = createFakeStudyApi();
  const send = vi.spyOn(api, 'sendEvents').mockResolvedValue({ acceptedIds: [initial!.eventId], duplicateIds: [], rejected: [] });
  await outbox.flush(api);
  expect(send).not.toHaveBeenCalled();
  await outbox.finish(batch.pendingEvents, { acceptedIds: [], duplicateIds: [], rejected: [{ eventId: initial!.eventId, code: 'EVENT_INVALID', retryable: true }] });
  const reloaded = make();
  expect(await displayed(reloaded, clock(3))).toBeUndefined();
  await reloaded.flush(api);
  expect(send.mock.calls[0]?.[0].events).toEqual([initial]);
  expect((await reloaded.prepare(attempt)).pendingEvents).toEqual([]);
  (await db).close();
});

it('F-07.7 reports the discarded oldest range when the queue fills', async () => {
  const { outbox, db } = setup(4);
  await displayed(outbox, clock(1));
  for (let value = 1; value <= 3; value++) {
    await outbox.emit({ eventType: 'CONFIDENCE_SELECTED', phase: 'INITIAL', attemptId: attempt, payload: { previousValue: value - 1, value } }, clock(value + 1));
  }
  const { pendingEvents } = await outbox.prepare(attempt);
  expect(pendingEvents).toHaveLength(4);
  expect(pendingEvents.map(({ sequenceNumber }) => sequenceNumber)).toEqual([2, 3, 4, 5]);
  expect(pendingEvents.find(({ eventType }) => eventType === 'TRACE_GAP_REPORTED')).toMatchObject({ payload: { reason: 'QUEUE_OVERFLOW', fromSequence: 1, toSequence: 1, droppedCount: 1 } });
  (await db).close();
});
