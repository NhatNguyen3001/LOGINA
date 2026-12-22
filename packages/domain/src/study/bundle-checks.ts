import type { ChallengeContent, QuestionContent, StudyBundle } from '@logina/contracts/study/internal';

const duplicates = (ids: string[]): string[] => [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && new Set([...a, ...b]).size === a.length;

/** What a challenge answers to, as one comparable word. */
const caseOf = (appliesTo: ChallengeContent['appliesTo']): string =>
  appliesTo.kind === 'ANY' ? 'ANY' : appliesTo.kind === 'OPTION' ? `OPTION ${appliesTo.optionId}` : `CORRECTNESS ${appliesTo.correct}`;

const casesFor = (question: QuestionContent): string[] => {
  if (question.challengeEligibility === 'ANY') return ['ANY'];
  if (question.challengeEligibility === 'BY_OPTION') return (question.options ?? []).map((option) => `OPTION ${option.id}`);
  return ['CORRECTNESS true', 'CORRECTNESS false'];
};

function checkAnswerKey(question: QuestionContent): string | null {
  const key = question.answerKey;
  if (key.type !== question.type) return 'answerKey type';
  if (key.type === 'Q1') return (question.options ?? []).some((option) => option.id === key.optionId) ? null : 'key option';
  if (key.type === 'Q4') {
    const slots = (question.slots ?? []).map((slot) => slot.id);
    const cards = new Set((question.cards ?? []).map((card) => card.id));
    const fits = sameSet(Object.keys(key.placements), slots) && Object.values(key.placements).every((card) => cards.has(card));
    return fits ? null : 'key placements';
  }
  const blanks = (question.segments ?? []).flatMap((segment) => (segment.type === 'BLANK' ? [segment.id] : []));
  return sameSet(key.blanks.map((blank) => blank.blankId), blanks) ? null : 'key blanks';
}

/** The invariants a study bundle must hold beyond its schema. Empty means importable. */
export function checkBundle({ config, texts, questions, challenges }: StudyBundle): string[] {
  const problems: string[] = [];
  for (const id of duplicates(questions.map((q) => q.questionId))) problems.push(`${id}: duplicate questionId`);
  for (const id of duplicates(challenges.map((c) => c.challengeId))) problems.push(`${id}: duplicate challengeId`);
  if (questions.length < config.questionCount) problems.push('bank smaller than questionCount');
  if (texts.formA.version !== config.versions.formA) problems.push('formA version differs from config.versions.formA');
  if (texts.formB.version !== config.versions.formB) problems.push('formB version differs from config.versions.formB');

  if (config.evaluationTiming === 'AT_END') problems.push('evaluationTiming AT_END is not built');

  const questionIds = new Set(questions.map((q) => q.questionId));
  for (const c of challenges) {
    if (!questionIds.has(c.questionId)) problems.push(`${c.challengeId}: unknown question ${c.questionId}`);
  }

  for (const question of questions) {
    const report = (problem: string) => problems.push(`${question.questionId}: ${problem}`);
    const parts = {
      option: question.options,
      slot: question.slots,
      card: question.cards,
      blank: question.segments?.flatMap((segment) => (segment.type === 'BLANK' ? [segment] : [])),
    };
    for (const [name, items] of Object.entries(parts)) {
      for (const id of duplicates((items ?? []).map((item) => item.id))) report(`duplicate ${name} ${id}`);
    }
    if (!config.enabledTypes.includes(question.type)) report(`type ${question.type} is not enabled`);
    const keyProblem = checkAnswerKey(question);
    if (keyProblem) report(keyProblem);

    const mine = challenges.filter((c) => c.questionId === question.questionId);
    if (config.allocation.unchallengedTypes.includes(question.type)) {
      if (mine.length > 0) report('unchallenged type has challenges');
      continue;
    }
    for (const condition of ['CC', 'MC'] as const) {
      for (const wanted of casesFor(question)) {
        const found = mine.filter((c) => c.condition === condition && caseOf(c.appliesTo) === wanted).length;
        if (found !== 1) report(`need exactly one ${condition} challenge for ${wanted}`);
      }
    }
  }
  return problems;
}
