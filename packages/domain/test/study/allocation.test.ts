import { readFileSync } from 'node:fs';
import { Allocation, QuestionContent, StudyBundle } from '@logina/contracts/study/internal';
import { describe, expect, it } from 'vitest';
import { allocate } from '../../src/study/allocation.js';
import type { Rng } from '../../src/study/random.js';

const fixture = StudyBundle.parse(
  JSON.parse(readFileSync(new URL('../../../../tools/study/fixtures/study.synthetic.json', import.meta.url), 'utf8')),
);

const ulid = (prefix: string, i: number) => `${prefix}_${String(i).padStart(26, '0')}`;
const ids = (n: number) => ({
  sessionId: ulid('sse', 1),
  attemptIds: Array.from({ length: n }, (_, i) => ulid('sat', i + 1)),
  now: '2026-12-14T08:00:00.000Z',
});

/** Deterministic and fair (mulberry32), so the statistics below never flake. */
function seeded(seed: number): Rng {
  let state = seed >>> 0;
  return {
    randomInt: (maxExclusive) => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * maxExclusive);
    },
  };
}
const zero: Rng = { randomInt: () => 0 };

const choices = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i + 1}`, text: 'text' }));
const base = { version: 'v1', questionText: 'q', evidence: [], explanation: 'e', challengeEligibility: 'ANY' as const };
const q1 = (questionId: string) =>
  QuestionContent.parse({ ...base, questionId, type: 'Q1', options: choices('o', 3), answerKey: { type: 'Q1', optionId: 'o1' } });
const bank = [
  q1('a'),
  QuestionContent.parse({
    ...base,
    questionId: 'b',
    type: 'Q4',
    slots: choices('s', 4),
    cards: choices('c', 4),
    answerKey: { type: 'Q4', placements: { s1: 'c1', s2: 'c2', s3: 'c3', s4: 'c4' } },
  }),
  QuestionContent.parse({
    ...base,
    questionId: 'c',
    type: 'Q5',
    segments: [
      { type: 'TEXT', text: 'first' },
      { type: 'BLANK', id: 'b1', label: 'one' },
    ],
    answerKey: { type: 'Q5', blanks: [{ blankId: 'b1', accepted: ['x'] }] },
  }),
  q1('d'),
  q1('e'),
];
const config = { ...fixture.config, questionCount: 5 };

describe('allocate', () => {
  it('B-05.1 allocate with a scripted rng gives the exact order, conditions and display orders', () => {
    // Every draw 0: each Fisher-Yates pass rotates its list left by one.
    const allocation = Allocation.parse(allocate(config, bank, zero, ids(5)));
    expect(allocation).toMatchObject({
      sessionId: ulid('sse', 1),
      studyId: config.studyId,
      studyVersion: config.version,
      allocationPolicyVersion: config.versions.allocationPolicy,
      algorithmVersion: 'crypto-randomInt-v1',
    });
    expect(allocation.attempts.map((a) => [a.attemptId, a.index, a.questionId, a.conditionReservation, a.displayOrder])).toEqual([
      [ulid('sat', 1), 1, 'b', 'CC', { slotIds: ['s1', 's2', 's3', 's4'], cardIds: ['c2', 'c3', 'c4', 'c1'] }],
      [ulid('sat', 2), 2, 'c', 'NONE', {}],
      [ulid('sat', 3), 3, 'd', 'MC', { optionIds: ['o2', 'o3', 'o1'] }],
      [ulid('sat', 4), 4, 'e', 'MC', { optionIds: ['o2', 'o3', 'o1'] }],
      [ulid('sat', 5), 5, 'a', 'CC', { optionIds: ['o2', 'o3', 'o1'] }],
    ]);
  });

  it('B-05.1 samples questionCount questions without replacement from a bigger bank', () => {
    const allocation = allocate({ ...config, questionCount: 3 }, bank, seeded(1), ids(3));
    expect(new Set(allocation.attempts.map((a) => a.questionId)).size).toBe(3);
  });

  it('B-05.2 every allocation has |CC - MC| <= 1 over challenged types and NONE for Q5', () => {
    const rng = seeded(2);
    for (let run = 0; run < 2000; run++) {
      const questionCount = 1 + (run % 5);
      const { attempts } = allocate({ ...config, questionCount }, bank, rng, ids(questionCount));
      const count = (condition: string) => attempts.filter((a) => a.conditionReservation === condition).length;
      expect(Math.abs(count('CC') - count('MC'))).toBeLessThanOrEqual(1);
      for (const a of attempts) expect(a.conditionReservation === 'NONE').toBe(a.questionId === 'c');
    }
  });

  it('B-05.2 an unchallenged share reserves NONE for that share of the eligible attempts', () => {
    const allocationConfig = { ...config.allocation, conditionShares: { CC: 0.25, MC: 0.25 }, unchallengedShare: 0.5 };
    const { attempts } = allocate({ ...config, allocation: allocationConfig }, bank, seeded(3), ids(5));
    expect(attempts.map((a) => a.conditionReservation).sort()).toEqual(['CC', 'MC', 'NONE', 'NONE', 'NONE']);
  });

  it('B-05.3 over 10000 allocations each question appears in each position uniformly (3 standard errors)', () => {
    const rng = seeded(4);
    const runs = 10_000;
    const seen = new Map<string, number>();
    for (let run = 0; run < runs; run++) {
      for (const a of allocate(config, bank, rng, ids(5)).attempts) {
        const cell = `${a.questionId}@${a.index}`;
        seen.set(cell, (seen.get(cell) ?? 0) + 1);
      }
    }
    const p = 1 / bank.length;
    const margin = 3 * Math.sqrt(runs * p * (1 - p));
    expect(seen.size).toBe(25);
    for (const [cell, count] of seen) expect(Math.abs(count - runs * p), cell).toBeLessThanOrEqual(margin);
  });

  it('B-05.4 Q4 slots and Q5 segments keep authored order; options and cards are shuffled', () => {
    const rng = seeded(5);
    const orders = new Set<string>();
    for (let run = 0; run < 200; run++) {
      for (const a of allocate(config, bank, rng, ids(5)).attempts) {
        const { slotIds, cardIds, optionIds } = a.displayOrder;
        if (a.questionId === 'b') {
          expect(slotIds).toEqual(['s1', 's2', 's3', 's4']);
          expect([...cardIds!].sort()).toEqual(['c1', 'c2', 'c3', 'c4']);
          orders.add(cardIds!.join());
        }
        if (a.questionId === 'c') expect(a.displayOrder).toEqual({});
        if (a.questionId === 'a') orders.add(optionIds!.join());
      }
    }
    expect(orders.size).toBeGreaterThan(20);
    const fixed = allocate({ ...config, allocation: { ...config.allocation, shuffleOptions: false } }, bank, seeded(5), ids(5));
    expect(fixed.attempts.find((a) => a.questionId === 'a')!.displayOrder).toEqual({ optionIds: ['o1', 'o2', 'o3'] });
  });
});
