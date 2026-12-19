import type { SessionView } from '@logina/contracts/study';
import { sessionIdentities, type StoredSession, type StoredSessionIdentity } from '@logina/db/study';
import type { StudyContentCache } from '../content-cache.js';
import type { StudyAppDeps } from '../app.js';
import { StudyError } from '../errors.js';
import { expireIfDue, requireSession } from '../run-transition.js';
import { toSessionView } from '../session-view.js';

export type SessionDeps = StudyAppDeps & { content: StudyContentCache };

export async function ownIdentity(deps: SessionDeps, uid: string): Promise<StoredSessionIdentity> {
  const identity = await sessionIdentities.get(deps.identityDb, [uid, deps.env.STUDY_ID]);
  if (!identity) throw new StudyError('SESSION_NOT_FOUND', 'No session.');
  return identity;
}

/**
 * The caller's session with expiry applied. A half-created one (identity written, session not) does
 * not exist yet for any read.
 */
export async function ownSession(deps: SessionDeps, uid: string): Promise<{ identity: StoredSessionIdentity; session: StoredSession }> {
  const identity = await ownIdentity(deps, uid);
  const session = await expireIfDue(deps.db, await requireSession(deps.db, identity.sessionId), deps.now());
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
