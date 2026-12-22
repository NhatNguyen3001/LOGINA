import type { ParticipantChallenge, SessionView } from '@logina/contracts/study';
import type { ChallengeAssignment } from '@logina/contracts/study/internal';
import { newId } from '@logina/db';
import { assignments, attempts, deliveries, type StoredSession } from '@logina/db/study';
import { checkGuards, ROUTE_GUARDS } from '@logina/domain/study';
import { StudyError } from '../errors.js';
import { applyChange, inSessionTx, requireSession, toSessionState } from '../run-transition.js';
import { ownIdentity, viewOf, type SessionDeps } from './session.js';

/**
 * T6 and T6b. The first call records the delivery and commits before the text goes out, so any text a
 * participant could have seen has a record. Later calls write nothing.
 */
export async function challenge(
  deps: SessionDeps,
  uid: string,
  attemptId: string,
): Promise<{ session: SessionView; challenge: ParticipantChallenge }> {
  const { db } = deps;
  const { sessionId } = await ownIdentity(deps, uid);
  const { studyId, studyVersion } = await requireSession(db, sessionId);
  const content = await deps.content.getVersion(studyId, studyVersion);
  const now = deps.now();
  const eventId = newId('ssv');

  const { session, assignment } = await inSessionTx<{ session: StoredSession; assignment: ChallengeAssignment }>(db, sessionId, now, async (tx, before, expiry) => {
    const current = expiry ? { ...before, ...expiry.patch } : before;
    const refused = checkGuards(toSessionState(current), ROUTE_GUARDS.challenge, { attemptId });
    if (refused) return { refused };
    const assignment = await assignments.get(db, [sessionId, attemptId], tx);
    if (!assignment) throw new StudyError('INTERNAL', 'Something went wrong. Please try again.');
    if (current.currentPhase === 'RECONSIDERATION') return { value: { session: current, assignment } };

    const at = now.toISOString();
    const session = applyChange(
      tx,
      db,
      before,
      {
        patch: { currentPhase: 'RECONSIDERATION' },
        events: [{ eventId, eventType: 'CHALLENGE_DELIVERED', attemptId, assignmentId: assignment.assignmentId, attemptPhase: 'RECONSIDERATION' }],
        writes: [
          (t) =>
            deliveries.create(t, db, [sessionId, attemptId], {
              assignmentId: assignment.assignmentId,
              attemptId,
              deliveredAt: at,
              serverEventId: eventId,
            }),
          (t) => attempts.update(t, db, [sessionId, attemptId], { phase: 'RECONSIDERATION', deliveredAt: at }),
        ],
      },
      now,
    );
    return { value: { session, assignment } };
  });

  const variant = content.challenges.find((c) => c.challengeId === assignment.challengeId);
  if (!variant) throw new StudyError('INTERNAL', 'Something went wrong. Please try again.');
  return { session: await viewOf(deps, session), challenge: { assignmentId: assignment.assignmentId, text: variant.text } };
}
