import type { ChallengeContent, QuestionContent } from '@logina/contracts/study/internal';
import { describe, expect, it } from 'vitest';
import { chooseChallenge } from '../../src/study/challenge.js';

const question = (challengeEligibility: QuestionContent['challengeEligibility'], type: 'Q1' | 'Q5' = 'Q1') =>
  ({ questionId: 'q', type, challengeEligibility }) as QuestionContent;
const variant = (condition: 'CC' | 'MC', appliesTo: ChallengeContent['appliesTo'], questionId = 'q') =>
  ({ challengeId: `${questionId}-${condition}-${JSON.stringify(appliesTo)}`, questionId, condition, appliesTo }) as ChallengeContent;
const initial = (optionId: string, correct: boolean) => ({
  answer: { type: 'Q1' as const, optionId },
  score: { correct, partsCorrect: correct ? 1 : 0, partsTotal: 1 },
});
const choose = (q: QuestionContent, reservation: 'CC' | 'MC' | 'NONE', answer: ReturnType<typeof initial>, challenges: ChallengeContent[]) =>
  chooseChallenge(q, reservation, answer, challenges, ['Q5']);

describe('challenge choice', () => {
  it('B-06.3 chooseChallenge picks ANY, BY_OPTION and BY_CORRECTNESS variants; never the other condition', () => {
    const any = variant('CC', { kind: 'ANY' });
    expect(choose(question('ANY'), 'CC', initial('a', true), [variant('MC', { kind: 'ANY' }), any, variant('CC', { kind: 'ANY' }, 'other')])).toEqual({
      kind: 'ASSIGN',
      challenge: any,
    });

    const onB = variant('MC', { kind: 'OPTION', optionId: 'b' });
    const byOption = [variant('MC', { kind: 'OPTION', optionId: 'a' }), onB];
    expect(choose(question('BY_OPTION'), 'MC', initial('b', false), byOption)).toEqual({ kind: 'ASSIGN', challenge: onB });

    const wrong = variant('CC', { kind: 'CORRECTNESS', correct: false });
    const byCorrectness = [variant('CC', { kind: 'CORRECTNESS', correct: true }), wrong];
    expect(choose(question('BY_CORRECTNESS'), 'CC', initial('a', false), byCorrectness)).toEqual({ kind: 'ASSIGN', challenge: wrong });

    // Only the other condition matches: nothing is substituted.
    expect(choose(question('ANY'), 'MC', initial('a', true), [any])).toEqual({ kind: 'UNAVAILABLE' });
    expect(choose(question('BY_OPTION'), 'MC', initial('c', false), byOption)).toEqual({ kind: 'UNAVAILABLE' });
  });

  it('B-06.3 no challenge for a NONE reservation or an unchallenged type', () => {
    const any = variant('CC', { kind: 'ANY' });
    expect(choose(question('ANY'), 'NONE', initial('a', true), [any])).toEqual({ kind: 'NONE' });
    expect(choose(question('ANY', 'Q5'), 'CC', initial('a', true), [any])).toEqual({ kind: 'NONE' });
  });
});
