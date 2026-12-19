import { readFileSync } from 'node:fs';
import { StudyBundle } from '@logina/contracts/study/internal';
import { describe, expect, it } from 'vitest';
import { checkBundle } from '../../src/study/index.js';

const synthetic = StudyBundle.parse(
  JSON.parse(readFileSync(new URL('../../../../tools/study/fixtures/study.synthetic.json', import.meta.url), 'utf8')),
);
const problemsAfter = (breakIt: (bundle: StudyBundle) => void): string[] => {
  const bundle = structuredClone(synthetic);
  breakIt(bundle);
  return checkBundle(bundle);
};
const question = (bundle: StudyBundle, id: string) => bundle.questions.find((q) => q.questionId === id)!;
const challengesOf = (bundle: StudyBundle, id: string) => bundle.challenges.filter((c) => c.questionId === id);

describe('checkBundle', () => {
  it('B-03.1 the synthetic bundle passes checkBundle', () => {
    expect(checkBundle(synthetic)).toEqual([]);
  });

  const cases: [string, (bundle: StudyBundle) => void, string][] = [
    ['duplicate questionId', (b) => b.questions.push(structuredClone(question(b, 'q5-sum'))), 'q5-sum: duplicate questionId'],
    ['duplicate challengeId', (b) => b.challenges.push(structuredClone(challengesOf(b, 'q1-bus')[0]!)), 'duplicate challengeId'],
    ['duplicate option id', (b) => question(b, 'q1-bus').options!.push({ id: 'xe-2', text: 'x' }), 'q1-bus: duplicate option'],
    ['bank smaller than questionCount', (b) => void (b.config.questionCount = 7), 'bank smaller than questionCount'],
    ['answerKey of another type', (b) => void (question(b, 'q1-bus').answerKey = question(b, 'q5-sum').answerKey), 'q1-bus: answerKey type'],
    ['Q1 key names no option', (b) => void (question(b, 'q1-bus').answerKey = { type: 'Q1', optionId: 'nope' }), 'q1-bus: key option'],
    ['Q4 key names no card', (b) => void (question(b, 'q4-chart').answerKey = { type: 'Q4', placements: { 'cot-a': 'nope', 'cot-b': 'cao-nhat', 'cot-c': 'thu-hai', 'cot-d': 'thap-nhat' } }), 'q4-chart: key placements'],
    ['Q4 key leaves a slot out', (b) => void (question(b, 'q4-chart').answerKey = { type: 'Q4', placements: { 'cot-a': 'thu-ba' } }), 'q4-chart: key placements'],
    ['Q5 key misses a blank', (b) => void (question(b, 'q5-sum').answerKey = { type: 'Q5', blanks: [{ blankId: 'so-nu', accepted: ['18'] }] }), 'q5-sum: key blanks'],
    ['challenge for an unchallenged type', (b) => b.challenges.push({ ...structuredClone(challengesOf(b, 'q1-bus')[0]!), challengeId: 'extra', questionId: 'q5-sum' }), 'q5-sum: unchallenged type has challenges'],
    ['challenge for no question', (b) => b.challenges.push({ ...structuredClone(challengesOf(b, 'q1-bus')[0]!), challengeId: 'extra', questionId: 'ghost' }), 'extra: unknown question ghost'],
    ['missing CC for ANY', (b) => void (b.challenges = b.challenges.filter((c) => !(c.questionId === 'q1-bus' && c.condition === 'CC'))), 'q1-bus: need exactly one CC challenge'],
    ['two MC for one option', (b) => b.challenges.push({ ...structuredClone(challengesOf(b, 'q1-rainfall').find((c) => c.condition === 'MC')!), challengeId: 'extra' }), 'q1-rainfall: need exactly one MC challenge'],
    ['missing correctness case', (b) => void (b.challenges = b.challenges.filter((c) => !(c.questionId === 'q4-process' && c.appliesTo.kind === 'CORRECTNESS' && !c.appliesTo.correct))), 'q4-process: need exactly one CC challenge for CORRECTNESS false'],
    ['form A version', (b) => void (b.texts.formA.version = 'other'), 'formA version'],
    ['form B version', (b) => void (b.texts.formB.version = 'other'), 'formB version'],
    ['evaluation timing that is not built', (b) => void (b.config.evaluationTiming = 'AT_END'), 'AT_END'],
    ['a question of a disabled type', (b) => void (b.config.enabledTypes = ['Q1', 'Q4']), 'q5-sum: type Q5 is not enabled'],
  ];

  it.each(cases)('B-03.2 checkBundle reports each broken invariant: %s', (_, breakIt, message) => {
    expect(problemsAfter(breakIt).join('\n')).toContain(message);
  });
});
