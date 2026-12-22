export interface Rng {
  /** Uniform integer in [0, maxExclusive). */
  randomInt(maxExclusive: number): number;
}

/** Fisher-Yates from the end. Returns a new array. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.randomInt(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** k items without replacement (partial Fisher-Yates from the front). */
export function sample<T>(items: readonly T[], k: number, rng: Rng): T[] {
  if (!Number.isInteger(k) || k < 0 || k > items.length) throw new RangeError(`cannot sample ${k} of ${items.length}`);
  const out = items.slice();
  for (let i = 0; i < k; i++) {
    const j = i + rng.randomInt(out.length - i);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out.slice(0, k);
}
