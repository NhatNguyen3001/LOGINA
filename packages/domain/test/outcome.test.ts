import { describe, expect, it } from 'vitest';
import type { Artifact } from '@logina/contracts';
import { loadFixture, type DraftFixture } from '../src/fixtures.js';
import type { Q1Labels } from '../src/selector.js';
import type { ServerBody } from '../src/facts.js';
import { confidenceFlag, judgeArtifact, outcomeOf, type Outcome, type Verdict } from '../src/outcome.js';

const q1Draft = loadFixture('q1-v4', 'en') as DraftFixture;
const labels: Q1Labels = {
  answers: Object.fromEntries(q1Draft.answerOptions!.map((a) => [a.answerOptionId, (a as unknown as { answerCorrectness: string }).answerCorrectness])),
  evidence: Object.fromEntries(q1Draft.generatedE!.map((e) => [e.generatedEId, (e as unknown as { qualityRelativeToCorrectA: string }).qualityRelativeToCorrectA])),
  pairs: Object.fromEntries(q1Draft.pairAlignments!.map((p) => [`${p.answerOptionId}__${p.generatedEId}`, p.pairAlignment])),
};
const emptyLabels: Q1Labels = { answers: {}, evidence: {}, pairs: {} };
const body = (name: 'q2' | 'q3' | 'q4-v4' | 'q5'): ServerBody => (loadFixture(name, 'en') as DraftFixture).taskBody as ServerBody;

const judge = (artifact: Artifact, serverBody?: ServerBody) => judgeArtifact(artifact, labels, serverBody);
const q1 = (answerId: string, evidenceId: string): Artifact => ({ slot: 'Q1', answerId, evidenceId });
const q2 = (orderedCardIds: string[]): Artifact => ({ slot: 'Q2', orderedCardIds });
const q3 = (reasonId: string): Artifact => ({ slot: 'Q3', judgmentOptionId: 'O1', tradeOffId: 'D1', reasonId });
const v = (right: boolean): Verdict => ({ right, reasonKey: 'x' });

const q4Misfit: Artifact = { slot: 'Q4', placements: [{ slotId: 'shown', cardId: 'C2' }, { slotId: 'missing', cardId: 'C3' }, { slotId: 'needed', cardId: 'C5' }] };
const q4Fit: Artifact = { slot: 'Q4', placements: [{ slotId: 'shown', cardId: 'C1' }, { slotId: 'missing', cardId: 'C3' }, { slotId: 'needed', cardId: 'C5' }] };
const q5Open: Artifact = { slot: 'Q5', answers: [{ starterId: 's1', text: 'skills and training' }, { starterId: 's2', text: 'unsure', declared: 'DONT_KNOW' }] };
const q5Done: Artifact = { slot: 'Q5', answers: [{ starterId: 's1', text: 'skills' }, { starterId: 's2', text: 'income' }, { starterId: 's3', text: 'housing' }] };

describe('judgeArtifact', () => {
  it('Q1: correct statement with fully backing evidence is right', () => expect(judge(q1('A1', 'E1'))).toEqual({ right: true, reasonKey: 'q1.full' }));
  it('Q1: correct statement with partial evidence is wrong (Review Focus 5)', () => expect(judge(q1('A1', 'E2'))).toEqual({ right: false, reasonKey: 'q1.partial' }));
  it('Q1: correct statement with contradicting or irrelevant evidence names the bucket', () => {
    expect(judge(q1('A1', 'E3')).reasonKey).toBe('q1.contradicts');
    expect(judge(q1('A1', 'E4')).reasonKey).toBe('q1.irrelevant');
  });
  it('Q1: wrong statement is wrong whatever the evidence', () => expect(judge(q1('A2', 'E1')).reasonKey).toBe('q1.wrongStatement'));
  it('Q2: K2,K1,K3,K4 is right, K4,K1,K2,K3 is wrong', () => {
    const b = body('q2');
    expect(judge(q2(['K2', 'K1', 'K3', 'K4']), b).right).toBe(true);
    expect(judge(q2(['K4', 'K1', 'K2', 'K3']), b)).toEqual({ right: false, reasonKey: 'q2.order' });
  });
  it('Q2: top two right but tail swapped is right', () => expect(judge(q2(['K1', 'K2', 'K4', 'K3']), body('q2')).right).toBe(true));
  it('Q2: an accepted order that is not a list is skipped, not thrown on', () => {
    const b = { acceptedOrders: [{ order: ['K1', 'K2', 'K3', 'K4'] }, ['K2', 'K1', 'K3', 'K4']] } as unknown as ServerBody;
    expect(judge(q2(['K2', 'K1', 'K3', 'K4']), b).right).toBe(true);
    expect(judge(q2(['K1', 'K2', 'K3', 'K4']), b)).toEqual({ right: false, reasonKey: 'q2.order' });
  });
  it('Q3: R1 is right, R2 is wrong', () => {
    const b = body('q3');
    expect(judge(q3('R1'), b)).toEqual({ right: true, reasonKey: 'q3.ok' });
    expect(judge(q3('R2'), b)).toEqual({ right: false, reasonKey: 'q3.reason' });
  });
  it('Q4: a misfit names its slot, a full fit is right', () => {
    expect(judge(q4Misfit, body('q4-v4'))).toEqual({ right: false, reasonKey: 'q4.misfit', reasonParams: { slotId: 'shown' } });
    expect(judge(q4Fit, body('q4-v4'))).toEqual({ right: true, reasonKey: 'q4.ok' });
  });
  it('Q5: a declared "do not know" names its starter', () => {
    expect(judge(q5Open, body('q5'))).toEqual({ right: false, reasonKey: 'q5.open', reasonParams: { starterId: 's2' } });
    expect(judge(q5Done, body('q5'))).toEqual({ right: true, reasonKey: 'q5.ok' });
  });
  it('missing rules never throw and judge right (Review Focus 2)', () => {
    for (const a of [q2(['K1']), q3('R9')]) expect(judgeArtifact(a, emptyLabels, {}).right).toBe(true);
    expect(judgeArtifact(q2(['K1']), emptyLabels).right).toBe(true);
  });
});

describe('outcomeOf', () => {
  it.each([
    [true, true, 'RIGHT_RIGHT'],
    [false, true, 'WRONG_RIGHT'],
    [true, false, 'RIGHT_WRONG'],
    [false, false, 'WRONG_WRONG'],
  ] as const)('%s then %s is %s', (a, b, o) => expect(outcomeOf(v(a), v(b))).toBe(o));
});

describe('confidenceFlag', () => {
  it('sure and wrong', () => expect(confidenceFlag(['WRONG_WRONG', 'RIGHT_WRONG', 'RIGHT_RIGHT', 'RIGHT_RIGHT', 'RIGHT_RIGHT'], [9, 8, 8, 7, 7])).toBe('CONFIDENT_NEEDS_HELP'));
  it('unsure and right', () => expect(confidenceFlag(['RIGHT_RIGHT', 'RIGHT_RIGHT', 'WRONG_RIGHT', 'RIGHT_RIGHT', 'WRONG_WRONG'], [3, 4, 4, 3, 4])).toBe('UNSURE_DOING_WELL'));
  it('unfinished attempt has no flag', () => expect(confidenceFlag(['WRONG_WRONG', 'WRONG_WRONG'], [9, 9])).toBeUndefined());
  it('middling confidence has no flag', () => expect(confidenceFlag(Array<Outcome>(5).fill('WRONG_WRONG'), [5, 5, 5, 5, 5])).toBeUndefined());
});
