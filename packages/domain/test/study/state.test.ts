import { describe, expect, it } from 'vitest';
import type { Rng } from '../../src/study/random.js';
import {
  applyExpiry,
  checkGuards,
  endSession,
  isLegal,
  ROUTE_GUARDS,
  startSession,
  type SessionState,
} from '../../src/study/state.js';

const NOW = new Date('2026-12-14T08:00:00.000Z');
const later = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

const created: SessionState = {
  status: 'CREATED',
  stage: 'INSTRUCTIONS',
  access: 'OPEN',
  stateVersion: 1,
  currentAttemptId: null,
  currentPhase: null,
  currentEvaluationAttemptId: null,
  expiresAt: null,
};
const task: SessionState = {
  ...created,
  status: 'ACTIVE',
  stage: 'TASK',
  stateVersion: 2,
  currentAttemptId: 'a1',
  currentPhase: 'INITIAL_ANSWERING',
  expiresAt: later(100).toISOString(),
};
const paused: SessionState = { ...task, status: 'PAUSED' };
const ended: SessionState = { ...created, status: 'ENDED', stage: 'DEBRIEF' };

const attempt = (attemptId: string, phase: 'NOT_STARTED' | 'INITIAL_ANSWERING' | 'CLOSED', submittedAt: string | null = null) => ({
  attemptId,
  phase,
  submittedAt,
});

describe('guards', () => {
  const guard = (state: SessionState, route: keyof typeof ROUTE_GUARDS, req: { attemptId?: string; baseVersion?: number } = {}) =>
    checkGuards(state, ROUTE_GUARDS[route], req)?.code ?? null;

  it('B-05.11 start is legal only from CREATED / INSTRUCTIONS', () => {
    expect(guard(created, 'start', { baseVersion: 1 })).toBeNull();
    expect(guard(task, 'start')).toBe('INVALID_PHASE');
    expect(guard(paused, 'start')).toBe('SESSION_PAUSED');
    expect(guard(ended, 'start')).toBe('SESSION_ENDED');
  });

  it('B-05.11 task routes need an ACTIVE session in TASK with the current attempt', () => {
    for (const route of ['getTask', 'saveDraft'] as const) {
      const req = { attemptId: 'a1' };
      expect(guard(task, route, req)).toBeNull();
      expect(guard(created, route, req)).toBe('INVALID_PHASE');
      expect(guard(paused, route, req)).toBe('SESSION_PAUSED');
      expect(guard(ended, route, req)).toBe('SESSION_ENDED');
      expect(guard({ ...task, stage: 'EVALUATION' }, route, req)).toBe('INVALID_PHASE');
    }
    expect(guard(task, 'saveDraft', { attemptId: 'a2' })).toBe('INVALID_PHASE');
  });

  it('B-05.11 phase rules, access and version are checked in that order', () => {
    expect(guard(task, 'submit', { attemptId: 'a1' })).toBe('INVALID_PHASE');
    expect(guard({ ...task, currentPhase: 'RECONSIDERATION' }, 'submit', { attemptId: 'a1' })).toBeNull();
    expect(guard({ ...ended, access: 'BLOCKED' }, 'start')).toBe('SESSION_BLOCKED');
    expect(guard({ ...task, access: 'BLOCKED' }, 'getTask')).toBeNull();
    expect(checkGuards(task, ROUTE_GUARDS.saveDraft, { attemptId: 'a1', baseVersion: 1 })).toEqual({
      code: 'VERSION_CONFLICT',
      currentStateVersion: 2,
    });
  });
});

describe('start, end and expiry', () => {
  it('B-05.5 start opens the first attempt and fixes expiresAt from the time to live', () => {
    expect(startSession('a1', NOW, 10_800)).toEqual({
      status: 'ACTIVE',
      stage: 'TASK',
      startedAt: NOW.toISOString(),
      expiresAt: later(10_800).toISOString(),
      currentAttemptId: 'a1',
      currentPhase: 'INITIAL_ANSWERING',
    });
  });

  it('B-05.10 a session is due from the exact expiry instant, and never once it has ended', () => {
    expect(applyExpiry(task, later(99))).toBeNull();
    expect(applyExpiry(task, later(100))).toBe('EXPIRED');
    expect(applyExpiry(paused, later(101))).toBe('EXPIRED');
    expect(applyExpiry(created, later(10_000))).toBeNull();
    expect(applyExpiry({ ...ended, expiresAt: task.expiresAt }, later(101))).toBeNull();
    // A blocked session belongs to its withdrawal.
    expect(applyExpiry({ ...task, access: 'BLOCKED' }, later(101))).toBeNull();
  });

  it('B-05.10 ending closes the open attempt, marks the rest unreached and drops pending evaluations', () => {
    const end = endSession(
      { status: 'ACTIVE', pausedAt: null, pausedMsServer: 0 },
      [attempt('a0', 'CLOSED', NOW.toISOString()), attempt('a1', 'INITIAL_ANSWERING'), attempt('a2', 'NOT_STARTED')],
      [
        { attemptId: 'a0', status: 'SUBMITTED' },
        { attemptId: 'a9', status: 'PENDING' },
      ],
      'EXPIRED',
      NOW,
    );
    expect(end.session).toEqual({
      status: 'ENDED',
      stage: 'DEBRIEF',
      endReason: 'EXPIRED',
      endedAt: NOW.toISOString(),
      pausedAt: null,
      pausedMsServer: 0,
      currentAttemptId: null,
      currentPhase: null,
      currentEvaluationAttemptId: null,
      evaluationQueue: [],
    });
    expect(end.attempts).toEqual([
      { attemptId: 'a1', patch: { phase: 'CLOSED', outcome: 'INCOMPLETE', closedAt: NOW.toISOString() } },
      { attemptId: 'a2', patch: { phase: 'CLOSED', outcome: 'NOT_REACHED', closedAt: NOW.toISOString() } },
    ]);
    expect(end.evaluations).toEqual([{ attemptId: 'a9', patch: { status: 'INCOMPLETE', closedAt: NOW.toISOString() } }]);
  });

  it('B-05.10 an attempt with a final answer ends COMPLETED, and a pause in progress is counted', () => {
    const end = endSession(
      { status: 'PAUSED', pausedAt: later(-30).toISOString(), pausedMsServer: 5_000 },
      [attempt('a1', 'INITIAL_ANSWERING', NOW.toISOString())],
      [],
      'EXPIRED',
      NOW,
    );
    expect(end.attempts[0]!.patch.outcome).toBe('COMPLETED');
    expect(end.session).toMatchObject({ pausedAt: null, pausedMsServer: 35_000 });
  });

  it('B-05.11 only LEGAL_COMBINATIONS are reachable', () => {
    let seed = 7;
    const rng: Rng = { randomInt: (max) => (seed = (seed * 48_271) % 2_147_483_647) % max };
    const reached = new Set<string>();
    for (let run = 0; run < 500; run++) {
      let state: SessionState = created;
      for (let step = 0; step < 8; step++) {
        const at = later(rng.randomInt(20_000));
        const command = ['start', 'exit', 'tick'][rng.randomInt(3)] as 'start' | 'exit' | 'tick';
        const reason = command === 'tick' ? applyExpiry(state, at) : null;
        if (command === 'start' && !checkGuards(state, ROUTE_GUARDS.start, {})) {
          state = { ...state, ...startSession('a1', at, 10_800) };
        } else if (reason || (command === 'exit' && !checkGuards(state, ROUTE_GUARDS.exit, {}))) {
          const { session } = endSession({ status: state.status, pausedAt: null, pausedMsServer: 0 }, [], [], reason ?? 'EXITED', at);
          state = { ...state, ...session };
        }
        expect(isLegal(state), JSON.stringify(state)).toBe(true);
        reached.add(`${state.status}/${state.stage}`);
      }
    }
    expect([...reached].sort()).toEqual(['ACTIVE/TASK', 'CREATED/INSTRUCTIONS', 'ENDED/COMPLETE', 'ENDED/DEBRIEF']);
    expect(isLegal({ ...task, stage: 'DEBRIEF' })).toBe(false);
    expect(isLegal({ ...task, currentAttemptId: null })).toBe(false);
  });
});
