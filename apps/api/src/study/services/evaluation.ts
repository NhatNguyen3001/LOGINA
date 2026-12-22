import type { EvaluationView, SaveEvaluationDraftReq, SessionView, SubmitEvaluationReq } from '@logina/contracts/study';
import type { z } from 'zod';
import { Intent, type StudyConfig } from '@logina/contracts/study/internal';
import { allocations, assignments, evaluationResponses, evaluations } from '@logina/db/study';
import { checkGuards, ROUTE_GUARDS } from '@logina/domain/study';
import { StudyError } from '../errors.js';
import { guardError, inSessionTx, requireSession, toSessionState, type Change } from '../run-transition.js';
import { ownIdentity, ownSession, viewOf, type SessionDeps } from './session.js';
import { advance, commitTask, eventOn, type CommitInput, type TaskContext } from './task-commit.js';

const broken = () => new StudyError('INTERNAL', 'Something went wrong. Please try again.');

function checkExplanation(config: StudyConfig, explanation: string | null): void {
  if (explanation === null) return;
  if (!config.explanation.allowed || explanation.length > config.explanation.maxChars) {
    throw new StudyError('VALIDATION_FAILED', 'The explanation is not accepted.');
  }
}

/** The evaluation the session is waiting for. Reading it records nothing. */
export async function getEvaluation(deps: SessionDeps, uid: string): Promise<{ session: SessionView; evaluation: EvaluationView }> {
  const { db } = deps;
  const { session } = await ownSession(deps, uid);
  const attemptId = session.currentEvaluationAttemptId;
  const refused = checkGuards(toSessionState(session), ROUTE_GUARDS.getEvaluation, { attemptId });
  if (refused) throw guardError(refused);

  const ids = [session.sessionId, attemptId!] as [string, string];
  const [{ config, texts, questions, challenges }, allocation, evaluation, assignment] = await Promise.all([
    deps.content.getVersion(session.studyId, session.studyVersion),
    allocations.get(db, [session.sessionId]),
    evaluations.get(db, ids),
    assignments.get(db, ids),
  ]);
  const plan = allocation?.attempts.find((a) => a.attemptId === attemptId);
  const question = questions.find((q) => q.questionId === plan?.questionId);
  const challenge = challenges.find((c) => c.challengeId === assignment?.challengeId);
  if (!plan || !question || !challenge || !evaluation || !assignment) throw broken();

  return {
    session: await viewOf(deps, session),
    evaluation: {
      attemptId: plan.attemptId,
      assignmentId: assignment.assignmentId,
      questionIndex: plan.index,
      questionText: question.questionText,
      challengeText: challenge.text,
      prompt: texts.evaluation.prompt,
      options: Intent.options.map((id) => ({ id, label: texts.evaluation.options[id] })),
      explanationAllowed: config.explanation.allowed,
      explanationMaxLength: config.explanation.maxChars,
      draft: evaluation.draft,
      draftSeq: evaluation.draftSeq,
    },
  };
}

/** Keeps the highest `draftSeq`, like an answer draft. */
export async function saveEvaluationDraft(
  deps: SessionDeps,
  uid: string,
  body: z.infer<typeof SaveEvaluationDraftReq>,
): Promise<{ accepted: boolean; draftSeq: number }> {
  const { db } = deps;
  const { sessionId } = await ownIdentity(deps, uid);
  const { studyId, studyVersion } = await requireSession(db, sessionId);
  const { config } = await deps.content.getVersion(studyId, studyVersion);
  checkExplanation(config, body.explanation);

  return inSessionTx<{ accepted: boolean; draftSeq: number }>(db, sessionId, deps.now(), async (tx, session, expiry) => {
    const current = expiry ? { ...session, ...expiry.patch } : session;
    const refused = checkGuards(toSessionState(current), ROUTE_GUARDS.saveEvaluationDraft, { attemptId: body.attemptId });
    if (refused) return { refused };
    const stored = await evaluations.get(db, [sessionId, body.attemptId], tx);
    if (!stored) throw broken();
    if (body.draftSeq <= stored.draftSeq) return { value: { accepted: false, draftSeq: stored.draftSeq } };
    evaluations.update(tx, db, [sessionId, body.attemptId], {
      draft: { intent: body.intent, explanation: body.explanation },
      draftSeq: body.draftSeq,
    });
    return { value: { accepted: true, draftSeq: body.draftSeq } };
  });
}

export type EvaluationBody = Omit<SubmitEvaluationReq, 'pendingEvents'> & { pendingEvents: unknown[] };

/** T9. */
function submitChange(ctx: TaskContext, body: EvaluationBody): Change {
  const { db, content, session, attempt, now } = ctx;
  checkExplanation(content.config, body.explanation);
  const at = now.toISOString();
  const where = [session.sessionId, attempt.attemptId] as [string, string];
  const next = advance(ctx);
  return {
    patch: { stage: 'TASK', currentEvaluationAttemptId: null, ...next.patch },
    events: [
      eventOn(ctx, {
        eventType: body.decision === 'SUBMITTED' ? 'EVALUATION_SUBMITTED' : 'EVALUATION_SKIPPED',
        clientActionTime: body.actionTime,
        attemptPhase: 'CLOSED',
        attemptOutcome: attempt.outcome,
      }),
      ...next.events,
    ],
    writes: [
      (tx) =>
        evaluationResponses.create(tx, db, where, {
          attemptId: attempt.attemptId,
          decision: body.decision,
          intent: body.intent,
          explanation: body.explanation,
          actionTime: body.actionTime,
          decidedAt: at,
        }),
      (tx) => evaluations.update(tx, db, where, { status: body.decision, closedAt: at }),
      ...next.writes,
    ],
  };
}

export const submitEvaluation = (deps: SessionDeps, input: CommitInput<EvaluationBody>) =>
  commitTask(deps, 'submitEvaluation', input, { change: (ctx) => submitChange(ctx, input.body) });
