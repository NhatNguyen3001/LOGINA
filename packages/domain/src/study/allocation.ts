import type { Allocation, AttemptPlan, Condition, QuestionContent, StudyConfig } from '@logina/contracts/study/internal';
import { type Rng, sample, shuffle } from './random.js';

/**
 * BUSINESS-LOGIC section 3: select, order, reserve conditions, shuffle display orders.
 * IDs and time come from the caller, made before the transaction. The result is stored and never recomputed.
 */
export function allocate(
  config: StudyConfig,
  bank: readonly QuestionContent[],
  rng: Rng,
  ids: { sessionId: string; attemptIds: readonly string[]; now: string },
): Allocation {
  const picked = bank.length === config.questionCount ? bank : sample(bank, config.questionCount, rng);
  const ordered = shuffle(picked, rng);

  const { conditionShares: shares, unchallengedShare, unchallengedTypes, shuffleOptions } = config.allocation;
  const eligible = ordered.flatMap((q, i) => (unchallengedTypes.includes(q.type) ? [] : [i]));
  const nNone = Math.round(eligible.length * unchallengedShare);
  const challenged = eligible.length - nNone;
  const total = shares.CC + shares.MC;
  let nCC = total === 0 ? 0 : Math.floor((challenged * shares.CC) / total);
  let nMC = total === 0 ? 0 : Math.floor((challenged * shares.MC) / total);
  for (let left = challenged - nCC - nMC; left > 0; left--) {
    if (rng.randomInt(2) === 0) nCC++;
    else nMC++;
  }
  const conditions = shuffle(
    [...Array<Condition>(nCC).fill('CC'), ...Array<Condition>(nMC).fill('MC'), ...Array<Condition>(nNone).fill('NONE')],
    rng,
  );
  const reserved = new Map(eligible.map((at, i) => [at, conditions[i]!]));

  const idsOf = (items: ReadonlyArray<{ id: string }> | undefined) => (items ?? []).map((item) => item.id);
  const displayed = (items: string[]) => (shuffleOptions ? shuffle(items, rng) : items);
  const attempts: AttemptPlan[] = ordered.map((q, i) => ({
    attemptId: ids.attemptIds[i]!,
    index: i + 1,
    questionId: q.questionId,
    questionVersion: q.version,
    conditionReservation: reserved.get(i) ?? 'NONE',
    displayOrder:
      q.type === 'Q1'
        ? { optionIds: displayed(idsOf(q.options)) }
        : q.type === 'Q4'
          ? // Slots carry meaning (Step 1 to Step 4), so only the cards move.
            { slotIds: idsOf(q.slots), cardIds: displayed(idsOf(q.cards)) }
          : {},
  }));

  return {
    sessionId: ids.sessionId,
    studyId: config.studyId,
    studyVersion: config.version,
    allocationPolicyVersion: config.versions.allocationPolicy,
    algorithmVersion: 'crypto-randomInt-v1',
    attempts,
    createdAt: ids.now,
  };
}
