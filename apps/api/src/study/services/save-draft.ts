import type { SaveDraftReq } from '@logina/contracts/study';
import { attempts, drafts } from '@logina/db/study';
import { checkGuards, draftFits, ROUTE_GUARDS } from '@logina/domain/study';
import { StudyError } from '../errors.js';
import { inSessionTx, requireSession, toSessionState } from '../run-transition.js';
import { draftKind } from './get-task.js';
import { ownIdentity, type SessionDeps } from './session.js';

/** T4: keeps the highest `draftSeq`. No state version change and no event, so no idempotency record. */
export async function saveDraft(deps: SessionDeps, uid: string, body: SaveDraftReq): Promise<{ accepted: boolean; draftSeq: number }> {
  const { db } = deps;
  const { sessionId } = await ownIdentity(deps, uid);
  const { studyId, studyVersion } = await requireSession(db, sessionId);
  const { config, questions } = await deps.content.getVersion(studyId, studyVersion);
  const now = deps.now();
  const kind = draftKind(body.phase);

  return inSessionTx<{ accepted: boolean; draftSeq: number }>(db, sessionId, now, async (tx, session, expiry) => {
    const current = expiry ? { ...session, ...expiry.patch } : session;
    const refused =
      checkGuards(toSessionState(current), ROUTE_GUARDS.saveDraft, { attemptId: body.attemptId }) ??
      (current.currentPhase === body.phase ? null : { code: 'INVALID_PHASE' as const });
    if (refused) return { refused };

    const attempt = await attempts.get(db, [sessionId, body.attemptId], tx);
    const stored = await drafts.get(db, [sessionId, body.attemptId, kind], tx);
    const question = questions.find((q) => q.questionId === attempt?.questionId);
    if (!question || !draftFits(question, body.draft, { confidenceLevels: config.confidenceLevels, q5MaxChars: config.q5.maxChars })) {
      throw new StudyError('INVALID_ANSWER', 'The answer does not fit the question.');
    }
    const held = stored?.draftSeq ?? 0;
    if (body.draftSeq <= held) return { value: { accepted: false, draftSeq: held } };
    drafts.set(tx, db, [sessionId, body.attemptId, kind], { ...body.draft, draftSeq: body.draftSeq, savedAt: now.toISOString() });
    return { value: { accepted: true, draftSeq: body.draftSeq } };
  });
}
