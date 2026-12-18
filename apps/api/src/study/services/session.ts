import type { SessionView } from '@logina/contracts/study';
import { sessionIdentities, sessions, type StoredSession, type StoredSessionIdentity } from '@logina/db/study';
import type { StudyContentCache } from '../content-cache.js';
import type { StudyAppDeps } from '../app.js';
import { StudyError } from '../errors.js';
import { toSessionView } from '../session-view.js';

export type SessionDeps = StudyAppDeps & { content: StudyContentCache };

/** A half-created session (identity written, session not) does not exist yet for any read. */
async function ownSession(deps: SessionDeps, uid: string): Promise<{ identity: StoredSessionIdentity; session: StoredSession }> {
  const identity = await sessionIdentities.get(deps.identityDb, [uid, deps.env.STUDY_ID]);
  const session = identity && (await sessions.get(deps.db, [identity.sessionId]));
  if (!identity || !session) throw new StudyError('SESSION_NOT_FOUND', 'No session.');
  return { identity, session };
}

export async function viewOf(deps: SessionDeps, session: StoredSession): Promise<SessionView> {
  const { config } = await deps.content.getVersion(session.studyId, session.studyVersion);
  return toSessionView(session, deps.now(), config.evaluationTiming);
}

export async function getSession(deps: SessionDeps, uid: string): Promise<{ session: SessionView }> {
  return { session: await viewOf(deps, (await ownSession(deps, uid)).session) };
}

/** The one place the code is decrypted for display; a blocked session keeps it back. */
export function revealCode(deps: SessionDeps, identity: StoredSessionIdentity, session: StoredSession): Promise<string> {
  if (session.dataUseGate === 'BLOCKED') throw new StudyError('SESSION_BLOCKED', 'This session is blocked.');
  return deps.cipher.decrypt(identity.codeCiphertext);
}

export async function getCode(deps: SessionDeps, uid: string): Promise<{ participantCode: string }> {
  const { identity, session } = await ownSession(deps, uid);
  return { participantCode: await revealCode(deps, identity, session) };
}
