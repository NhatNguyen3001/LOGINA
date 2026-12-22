import type { CompletionView, DebriefView, SessionView } from '@logina/contracts/study';
import type { QuestionContent, StudyBundle } from '@logina/contracts/study/internal';
import { newId } from '@logina/db';
import { allocations, assignments, deliveries, type StoredSession } from '@logina/db/study';
import { checkGuards, ROUTE_GUARDS } from '@logina/domain/study';
import { StudyError } from '../errors.js';
import { guardError, runTransition, toSessionState } from '../run-transition.js';
import { ownIdentity, ownSession, revealCode, viewOf, type SessionDeps } from './session.js';

const broken = () => new StudyError('INTERNAL', 'Something went wrong. Please try again.');

/** The answer key of the pinned version, with the texts a person can read (D-16: item-specific). */
function correctAnswer(question: QuestionContent): DebriefView['items'][number]['correctAnswer'] {
  const { answerKey: key } = question;
  const textOf = (items: ReadonlyArray<{ id: string; text: string }> | undefined, id: string) => items!.find((item) => item.id === id)!.text;
  if (key.type === 'Q1') return { type: 'Q1', optionId: key.optionId, optionText: textOf(question.options, key.optionId) };
  if (key.type === 'Q4') {
    const placements = question.slots!.map((slot) => {
      const cardId = key.placements[slot.id]!;
      return { slotId: slot.id, slotText: slot.text, cardId, cardText: textOf(question.cards, cardId) };
    });
    return { type: 'Q4', placements };
  }
  const labels = new Map(question.segments!.flatMap((s): Array<[string, string]> => (s.type === 'BLANK' ? [[s.id, s.label]] : [])));
  return {
    type: 'Q5',
    blanks: key.blanks.map(({ blankId, accepted }) => ({ blankId, label: labels.get(blankId)!, acceptedText: accepted.join(' / ') })),
  };
}

/** One item per delivery record, in question order, whatever the condition or outcome (R-23). */
async function itemsOf(deps: SessionDeps, session: StoredSession, content: StudyBundle): Promise<DebriefView['items']> {
  const { db } = deps;
  const { sessionId } = session;
  const plans = (await allocations.get(db, [sessionId]))?.attempts ?? [];
  const items = await Promise.all(
    [...plans]
      .sort((a, b) => a.index - b.index)
      .map(async (plan) => {
        // Only a delivery record shows that the participant could have seen the text.
        if (!(await deliveries.get(db, [sessionId, plan.attemptId]))) return null;
        const assignment = await assignments.get(db, [sessionId, plan.attemptId]);
        const challenge = content.challenges.find((c) => c.challengeId === assignment?.challengeId);
        const question = content.questions.find((q) => q.questionId === plan.questionId);
        if (!challenge || !question) throw broken();
        return {
          attemptId: plan.attemptId,
          questionIndex: plan.index,
          questionText: question.questionText,
          deliveredChallenge: challenge.text,
          correction: challenge.correction,
          correctAnswer: correctAnswer(question),
        };
      }),
  );
  return items.filter((item) => item !== null);
}

const withdrawalOf = ({ texts }: StudyBundle) => ({
  instructions: texts.debrief.withdrawalInstructions,
  deadlineText: texts.debrief.withdrawalDeadlineText,
});

export async function getDebrief(deps: SessionDeps, uid: string): Promise<{ session: SessionView; debrief: DebriefView }> {
  const { session } = await ownSession(deps, uid);
  const refused = checkGuards(toSessionState(session), ROUTE_GUARDS.getDebrief, {});
  if (refused) throw guardError(refused);
  const content = await deps.content.getVersion(session.studyId, session.studyVersion);
  return {
    session: await viewOf(deps, session),
    debrief: {
      debriefVersion: session.pins.debriefVersion,
      title: content.texts.debrief.title,
      body: content.texts.debrief.body,
      items: await itemsOf(deps, session, content),
      withdrawal: withdrawalOf(content),
      contact: content.config.contact,
    },
  };
}

export interface AcknowledgeInput {
  uid: string;
  idempotencyKey: string;
  requestHash: string;
  baseVersion: number;
  debriefVersion: string;
}

/** T14. */
export async function acknowledgeDebrief(deps: SessionDeps, input: AcknowledgeInput): Promise<{ session: SessionView; replay: boolean }> {
  const { db, env } = deps;
  const { sessionId } = await ownIdentity(deps, input.uid);
  const now = deps.now();
  const eventId = newId('ssv');
  const result = await runTransition(db, {
    route: 'acknowledgeDebrief',
    sessionId,
    idempotencyKey: input.idempotencyKey,
    requestHash: input.requestHash,
    baseVersion: input.baseVersion,
    now,
    operationTtlDays: env.STUDY_OPERATION_TTL_DAYS,
    load: async () => null,
    apply: (session) => {
      if (input.debriefVersion !== session.pins.debriefVersion) throw new StudyError('VALIDATION_FAILED', 'Unknown debrief version.');
      return {
        patch: { stage: 'FINAL_CONSENT', debrief: { status: 'ACKNOWLEDGED', version: input.debriefVersion, acknowledgedAt: now.toISOString() } },
        events: [{ eventId, eventType: 'DEBRIEF_ACKNOWLEDGED' }],
        writes: [],
      };
    },
  });
  return { session: await viewOf(deps, result.session), replay: result.replay };
}

export async function getCompletion(deps: SessionDeps, uid: string): Promise<{ session: SessionView; completion: CompletionView }> {
  const { identity, session } = await ownSession(deps, uid);
  const refused = checkGuards(toSessionState(session), ROUTE_GUARDS.getCompletion, {});
  if (refused) throw guardError(refused);
  const content = await deps.content.getVersion(session.studyId, session.studyVersion);
  return {
    session: await viewOf(deps, session),
    completion: {
      title: content.texts.completion.title,
      body: content.texts.completion.body,
      participantCode: await revealCode(deps, identity, session),
      withdrawal: withdrawalOf(content),
      contact: content.config.contact,
    },
  };
}
