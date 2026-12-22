import { describe, expect, it } from 'vitest';
import { DELETION_TARGETS, KEPT_ON_WITHDRAWAL, NOT_PER_SESSION } from '../../src/study/deletion-targets.js';
import * as paths from '../../src/study/paths.js';

/** Collection names are the even segments of a path; every path function is called with placeholder IDs. */
const collections = [
  ...new Set(
    Object.values(paths).flatMap((path) =>
      (path as (...ids: string[]) => string)('x', 'x', 'x')
        .split('/')
        .filter((_, index) => index % 2 === 0),
    ),
  ),
];

describe('deletion registry', () => {
  it('B-02.5 every collection name used in paths.ts is in exactly one of deletion-targets.ts, KEPT_ON_WITHDRAWAL and NOT_PER_SESSION', () => {
    const lists: readonly (readonly string[])[] = [DELETION_TARGETS, KEPT_ON_WITHDRAWAL, NOT_PER_SESSION];
    for (const name of collections) expect(lists.filter((list) => list.includes(name)).length, name).toBe(1);
    expect(lists.flat().filter((name) => !collections.includes(name))).toEqual([]);
  });
});
