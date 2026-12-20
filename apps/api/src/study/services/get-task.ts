import type { ParticipantQuestion, SessionView } from '@logina/contracts/study';
import { allocations, assignments, drafts } from '@logina/db/study';
import { checkGuards, ROUTE_GUARDS } from '@logina/domain/study';
import { StudyError } from '../errors.js';
import { toQuestionView } from '../question-view.js';
import { guardError, toSessionState } from '../run-transition.js';
import { ownSession, viewOf, type SessionDeps } from './session.js';

export const draftKind = (phase: 'INITIAL_ANSWERING' | 'CHALLENGE_PENDING' | 'RECONSIDERATION') =>
  phase === 'INITIAL_ANSWERING' ? 'INITIAL' : 'FINAL';

export async function getTask(deps: SessionDeps, uid: string): Promise<{ session: SessionView; question: ParticipantQuestion }> {
  const { db, env } = deps;
  const { session } = await ownSession(deps, uid);
  const refused = checkGuards(toSessionState(session), ROUTE_GUARDS.getTask, {});
  if (refused) throw guardError(refused);

  const { sessionId, currentPhase: phase } = session;
  const attemptId = session.currentAttemptId!;
  const [content, allocation, draft, assignment] = await Promise.all([
    deps.content.getVersion(session.studyId, session.studyVersion),
    allocations.get(db, [sessionId]),
    drafts.get(db, [sessionId, attemptId, draftKind(phase!)]),
    // The text is shown only once delivery is recorded, which is what moves the phase on.
    phase === 'RECONSIDERATION' ? assignments.get(db, [sessionId, attemptId]) : null,
  ]);
  const plan = allocation?.attempts.find((a) => a.attemptId === attemptId);
  if (!plan) throw new StudyError('INTERNAL', 'Something went wrong. Please try again.');

  const question = await toQuestionView({
    content,
    plan,
    phase: phase!,
    totalQuestions: session.totalQuestions,
    draft,
    assignment,
    assets: { signUrl: deps.signUrl, ttlSeconds: env.STUDY_ASSET_URL_TTL_S },
  });
  return { session: await viewOf(deps, session), question };
}
