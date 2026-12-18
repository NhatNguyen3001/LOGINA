import { describe, expect, it } from 'vitest';
import { sample, shuffle, type Rng } from '../../src/study/index.js';

const scripted = (values: number[]): Rng => ({
  randomInt(max) {
    const v = values.shift();
    if (v === undefined || v < 0 || v >= max) throw new Error(`scripted value ${v} not in [0, ${max})`);
    return v;
  },
});

describe('study random primitives', () => {
  it('B-01.7 shuffle with a scripted rng gives the exact Fisher-Yates permutation', () => {
    const items = ['a', 'b', 'c', 'd'];
    expect(shuffle(items, scripted([0, 0, 0]))).toEqual(['b', 'c', 'd', 'a']);
    expect(items).toEqual(['a', 'b', 'c', 'd']);
  });

  it('B-01.7 sample takes k items without replacement and leaves the input alone', () => {
    const items = ['a', 'b', 'c', 'd'];
    expect(sample(items, 2, scripted([3, 0]))).toEqual(['d', 'b']);
    expect(sample(items, 0, scripted([]))).toEqual([]);
    expect(items).toEqual(['a', 'b', 'c', 'd']);
  });

  it('B-01.7 sample refuses a k it cannot draw', () => {
    for (const k of [-1, 1.5, 3]) expect(() => sample([1, 2], k, scripted([]))).toThrow(RangeError);
  });
});
