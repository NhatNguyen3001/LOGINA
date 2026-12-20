import type { FinalConsentReq, FormDocument, SessionView } from '@logina/contracts/study';
import { newId } from '@logina/db';
import { consentRecords, operations, runStudyTx, type StoredConsentRecord } from '@logina/db/study';
import { canonicalHash } from '@logina/domain';
import { checkGuards, ROUTE_GUARDS } from '@logina/domain/study';
import type { z } from 'zod';
import { StudyError } from '../errors.js';
import { guardError, requireSession, runTransition, toSessionState } from '../run-transition.js';
import { ownIdentity, ownSession, viewOf, type SessionDeps } from './session.js';

export interface FinalConsentInput {
  uid: string;
  idempotencyKey: string;
  requestId: string;
  body: z.infer<typeof FinalConsentReq>;
}

/** The Form B this session is pinned to, which stays the same when a newer study version becomes active. */
export async function getFinalForm(deps: SessionDeps, uid: string): Promise<{ session: SessionView; formB: z.infer<typeof FormDocument> }> {
  const { session } = await ownSession(deps, uid);
  const refused = checkGuards(toSessionState(session), ROUTE_GUARDS.getFinalForm, {});
  if (refused) throw guardError(refused);
  const { texts } = await deps.content.getVersion(session.studyId, session.studyVersion);
  return { session: await viewOf(deps, session), formB: texts.formB };
}

const alreadyDecided = () => new StudyError('INVALID_PHASE', 'A different decision is already recorded.');

/**
 * T15, across both databases: the consent record first, then the session. A record left by a failed
 * second write holds, so only the same decision can complete it.
 */
export async function finalConsent(deps: SessionDeps, input: FinalConsentInput): Promise<{ session: SessionView; replay: boolean }> {
  const { db, identityDb, env } = deps;
  const { body, idempotencyKey } = input;
  const { sessionId } = await ownIdentity(deps, input.uid);
  const session = await requireSession(db, sessionId);
  const requestHash = canonicalHash({ route: 'finalConsent', body });
  const state = toSessionState(session);
  if (state.access === 'BLOCKED') throw guardError({ code: 'SESSION_BLOCKED' });

  const done = await operations.get(db, [sessionId, idempotencyKey]);
  if (done && done.requestHash !== requestHash) throw new StudyError('IDEMPOTENCY_KEY_REUSED', 'This key was used for a different request.');
  if (session.formB.decision !== 'PENDING') {
    if (session.formB.decision !== body.decision) throw alreadyDecided();
    return { session: await viewOf(deps, session), replay: true };
  }
  // Before the identity write, so a request that cannot pass leaves no record.
  const refused = checkGuards(state, ROUTE_GUARDS.finalConsent, { baseVersion: body.baseVersion });
  if (refused) throw guardError(refused);

  const { texts } = await deps.content.getVersion(session.studyId, session.studyVersion);
  const { statements, version } = texts.formB;
  if (body.consentVersion !== version) throw new StudyError('INVALID_CONSENT_VERSION', 'The form has changed.');
  if (Object.keys(body.acknowledgements).some((id) => !statements.some((s) => s.id === id))) {
    throw new StudyError('VALIDATION_FAILED', 'Unknown statement.');
  }
  // Declining asks for nothing.
  if (body.decision === 'ACCEPTED' && statements.some((s) => s.required && body.acknowledgements[s.id] !== true)) {
    throw new StudyError('CONSENT_REQUIRED', 'A required statement is not acknowledged.');
  }

  const now = deps.now();
  const record = await runStudyTx(identityDb, async (tx) => {
    const existing = await consentRecords.get(identityDb, [sessionId, 'B'], tx);
    if (existing) return existing;
    const created: StoredConsentRecord = {
      sessionId,
      studyId: session.studyId,
      form: 'B',
      version,
      decision: body.decision,
      acknowledgements: body.acknowledgements,
      decidedAt: now.toISOString(),
      requestId: input.requestId,
    };
    consentRecords.create(tx, identityDb, [sessionId, 'B'], created);
    return created;
  });
  if (record.decision !== body.decision) throw alreadyDecided();

  const eventId = newId('ssv');
  const result = await runTransition(db, {
    route: 'finalConsent',
    sessionId,
    idempotencyKey,
    requestHash,
    baseVersion: body.baseVersion,
    now,
    operationTtlDays: env.STUDY_OPERATION_TTL_DAYS,
    load: async () => null,
    apply: () => ({
      patch: { stage: 'COMPLETE', formB: { decision: record.decision, version: record.version, decidedAt: record.decidedAt } },
      events: [{ eventId, eventType: 'FORM_B_RECORDED' }],
      writes: [],
    }),
  });
  return { session: await viewOf(deps, result.session), replay: result.replay };
}
