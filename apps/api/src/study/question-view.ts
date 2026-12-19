import type { Choice, Draft, Evidence, Interaction, ParticipantQuestion } from '@logina/contracts/study';
import type { ActivePhase, AttemptPlan, ChallengeAssignment, QuestionContent, StudyBundle } from '@logina/contracts/study/internal';
import type { StoredDraft } from '@logina/db/study';
import { emptyDraft } from '@logina/domain/study';
import type { StudyAppDeps } from './app.js';

/** The stored display order, so every reload shows the same screen. */
const inOrder = (items: readonly Choice[] | undefined, order: readonly string[] | undefined): Choice[] =>
  (order ?? []).map((id) => {
    const { text } = items!.find((item) => item.id === id)!;
    return { id, text };
  });

function interactionOf(question: QuestionContent, order: AttemptPlan['displayOrder'], maxChars: number): Interaction {
  if (question.type === 'Q1') return { type: 'Q1', options: inOrder(question.options, order.optionIds) };
  if (question.type === 'Q4') return { type: 'Q4', slots: inOrder(question.slots, order.slotIds), cards: inOrder(question.cards, order.cardIds) };
  return { type: 'Q5', segments: question.segments!, maxChars };
}

export interface QuestionViewInput {
  content: StudyBundle;
  plan: AttemptPlan;
  phase: ActivePhase;
  totalQuestions: number;
  draft: StoredDraft | null;
  assignment: ChallengeAssignment | null;
  assets: { signUrl: StudyAppDeps['signUrl']; ttlSeconds: number };
}

/** The participant-safe question: picked field by field, so no key, condition or correction can leak. */
export async function toQuestionView(input: QuestionViewInput): Promise<ParticipantQuestion> {
  const { content, plan, phase, draft, assignment, assets } = input;
  const question = content.questions.find((q) => q.questionId === plan.questionId)!;
  const evidence: Evidence[] = await Promise.all(
    question.evidence.map(async (item) =>
      item.type === 'IMAGE' || item.type === 'CHART' ? { ...item, assetUrl: await assets.signUrl(item.assetUrl, assets.ttlSeconds) } : item,
    ),
  );
  const shown: Draft = draft ? { answer: draft.answer, confidence: draft.confidence } : emptyDraft(question);
  const challenge = assignment && content.challenges.find((c) => c.challengeId === assignment.challengeId)!;
  return {
    attemptId: plan.attemptId,
    questionId: question.questionId,
    questionVersion: question.version,
    questionIndex: plan.index,
    totalQuestions: input.totalQuestions,
    type: question.type,
    questionText: question.questionText,
    evidence,
    interaction: interactionOf(question, plan.displayOrder, content.config.q5.maxChars),
    phase,
    confidenceLevels: content.config.confidenceLevels,
    draft: shown,
    draftSeq: draft?.draftSeq ?? 0,
    challenge: assignment && challenge ? { assignmentId: assignment.assignmentId, text: challenge.text } : null,
  };
}
