import { describe, expect, it } from 'vitest';
import { deriveDataUse } from '../../src/study/data-use.js';

const endedAt = '2026-12-01T08:00:00.000Z';
const end = Date.parse('2026-12-15T08:00:00.000Z');
const base = { isSynthetic: false, status: 'ENDED' as const, endedAt, formB: { decision: 'ACCEPTED' as const }, dataUseGate: 'OPEN' as const };

describe('data use', () => {
  it.each([
    ['a tombstone wins over everything', {}, true, end, 'EXCLUDED_WITHDRAWN'],
    ['a blocked session', { dataUseGate: 'BLOCKED' }, false, end, 'EXCLUDED_WITHDRAWN'],
    ['not ended', { status: 'ACTIVE', endedAt: null }, false, end, 'NOT_ENDED'],
    ['synthetic', { isSynthetic: true, formB: { decision: 'DECLINED' } }, false, end, 'SYNTHETIC_ONLY'],
    ['ended one millisecond ago', {}, false, Date.parse(endedAt) + 1, 'RESTRICTED_WINDOW_OPEN'],
    ['one millisecond before the window closes', {}, false, end - 1, 'RESTRICTED_WINDOW_OPEN'],
    ['exactly when the window closes', {}, false, end, 'RESEARCH_ELIGIBLE'],
    ['declined', { formB: { decision: 'DECLINED' } }, false, end, 'EXCLUDED_NO_FORM_B'],
    ['never decided', { formB: { decision: 'PENDING' } }, false, end, 'EXCLUDED_NO_FORM_B'],
  ])('B-10.4 %s', (_, changes, tombstone, now, expected) => {
    expect(deriveDataUse({ ...base, ...changes } as typeof base, tombstone, new Date(now), 14)).toBe(expected);
  });
});
