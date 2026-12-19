import { describe, expect, it } from 'vitest';
import { rowState, toFix, toLookAt, type ApprovalTask, type SlotRow } from '@/features/tasks/row-state';

const row = (over: Partial<SlotRow> = {}) => ({ slot: 'Q1', progress: 'READY', sufficiency: 'SUFFICIENT', draftStatus: 'MACHINE_PASS', ...over }) as SlotRow;
const task = (over: object = {}) => ({ slot: 'Q1', status: 'MACHINE_PASS', gatesSummary: { aggregate: 'MACHINE_PASS', gates: [] }, decisionsNeeded: [], acceptedWarning: false, ...over }) as unknown as ApprovalTask;
const finding = (over: object = {}) => ({ gateId: 'QG1', findingCode: 'A', explanationForTeacher: 'Too easy', overridable: true, ...over });
const translation = (status: string, over: object = {}) => ({ translation: { status, stuck: false, findings: [], ...over } });
const still = { running: false, uploaded: false };
const upload = { running: false, uploaded: true };

describe('rowState', () => {
  it('names each state a task can be in', () => {
    expect(rowState(row(), task(), still)).toBe('ready');
    expect(rowState(row(), task({ approvedAt: '2026-12-19T00:00:00.000Z' }), still)).toBe('approved');
    expect(rowState(row({ draftStatus: null, sufficiency: 'UNCERTAIN', progress: 'DRAFTING' }), undefined, still)).toBe('choice');
    expect(rowState(row({ draftStatus: null, progress: 'DRAFTING' }), undefined, { running: true, uploaded: false })).toBe('working');
    expect(rowState(row({ progress: 'FAILED' }), task(), still)).toBe('failed');
    expect(rowState(row(), task({ decisionsNeeded: [finding()] }), still)).toBe('look');
    expect(rowState(row(), task({ acceptedWarning: true }), still)).toBe('kept');
    expect(rowState(row(), task({ status: 'BLOCKED', gatesSummary: { gates: [{ gateId: 'QG5', status: 'BLOCKER', explanationForTeacher: 'x' }] } }), still)).toBe('fix');
  });

  it('a task is never ready before its check is read', () => {
    expect(rowState(row(), undefined, still)).toBe('working');
    expect(rowState(row(), task({ status: 'VALIDATING' }), still)).toBe('working');
    expect(rowState(row({ progress: 'CHECKING' }), task(), { running: true, uploaded: false })).toBe('working');
  });

  it('a warning that may not be kept has to be fixed', () => {
    const firm = task({ decisionsNeeded: [finding({ overridable: false })] });
    expect(rowState(row(), firm, still)).toBe('fix');
    expect(toFix(firm, false)).toHaveLength(1);
    expect(toLookAt(firm)).toHaveLength(0);
  });

  it('an upload waits for its translation; the sample does not', () => {
    expect(rowState(row(), task(), upload)).toBe('failed');
    expect(rowState(row(), task(translation('WORKING')), upload)).toBe('working');
    expect(rowState(row(), task(translation('WORKING', { stuck: true })), upload)).toBe('failed');
    expect(rowState(row(), task(translation('FAILED')), upload)).toBe('failed');
    expect(rowState(row(), task(translation('BLOCKED')), upload)).toBe('fix');
    expect(rowState(row(), task(translation('READY')), upload)).toBe('ready');
    expect(rowState(row(), task(translation('FAILED')), still)).toBe('ready');
  });

  it('the same warning under two codes is one thing to look at', () => {
    expect(toLookAt(task({ decisionsNeeded: [finding(), finding({ findingCode: 'B' })] }))).toHaveLength(1);
  });
});
