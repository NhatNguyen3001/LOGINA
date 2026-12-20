import { shuffle } from '@logina/domain/study';
import { describe, expect, it } from 'vitest';
import { cryptoRng } from '../../src/study/rng.js';

describe('study cryptoRng', () => {
  it('B-01.8 shuffle with cryptoRng: each item lands in each position with frequency within 3 standard errors over 10000 runs', () => {
    const runs = 10_000;
    const items = [0, 1, 2, 3];
    const counts = items.map(() => items.map(() => 0));
    for (let run = 0; run < runs; run++) {
      shuffle(items, cryptoRng).forEach((item, position) => counts[item]![position]!++);
    }
    const margin = 3 * Math.sqrt(runs * 0.25 * 0.75);
    for (const count of counts.flat()) expect(Math.abs(count - runs / 4)).toBeLessThanOrEqual(margin);
  });
});
