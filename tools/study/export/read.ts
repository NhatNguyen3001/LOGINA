import {
  ChallengeAssignment,
  ChallengeDelivery,
  Commit,
  EvaluationResponse,
  ServerEvent,
  StudyBundle,
} from '@logina/contracts/study/internal';
import {
  allocations,
  challenges,
  fromStored,
  paths,
  questions,
  StoredAttempt,
  StoredClientEvent,
  StoredEvaluation,
  versions,
  type StoredSession,
} from '@logina/db/study';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import type { z } from 'zod';

/** Event documents come back in ID order, which is random; replay ranks epochs by first appearance. */
export const inArrivalOrder = <T extends Pick<StoredClientEvent, 'receivedAt' | 'clientTimestamp' | 'sequenceNumber'>>(events: T[]): T[] =>
  [...events].sort(
    (a, b) =>
      Date.parse(a.receivedAt) - Date.parse(b.receivedAt) ||
      Date.parse(a.clientTimestamp) - Date.parse(b.clientTimestamp) ||
      a.sequenceNumber - b.sequenceNumber,
  );

/** Everything stored about one session, read in the export's snapshot. */
export async function readSession(db: Firestore, tx: Transaction, session: StoredSession) {
  const { sessionId } = session;
  const parse = <T>(schema: z.ZodType<T>, data: unknown) => schema.parse(fromStored(data));
  const one = async <T>(schema: z.ZodType<T>, path: string): Promise<T | null> => {
    const doc = await tx.get(db.doc(path));
    return doc.exists ? parse(schema, doc.data()) : null;
  };
  const many = async <T>(schema: z.ZodType<T>, name: string): Promise<T[]> =>
    (await tx.get(db.collection(`${paths.session(sessionId)}/${name}`))).docs.map((doc) => parse(schema, doc.data()));

  const plans = (await allocations.get(db, [sessionId], tx))?.attempts ?? [];
  const stored = await many(StoredAttempt, 'attempts');
  const attempts = await Promise.all(
    stored
      .sort((a, b) => a.index - b.index)
      .map(async (attempt) => {
        const { attemptId } = attempt;
        const [initial, final, assignment, delivery, evaluation, response] = await Promise.all([
          one(Commit, paths.commit(sessionId, attemptId, 'INITIAL')),
          one(Commit, paths.commit(sessionId, attemptId, 'FINAL')),
          one(ChallengeAssignment, paths.assignment(sessionId, attemptId)),
          one(ChallengeDelivery, paths.delivery(sessionId, attemptId)),
          one(StoredEvaluation, paths.evaluation(sessionId, attemptId)),
          one(EvaluationResponse, paths.evaluationResponse(sessionId, attemptId)),
        ]);
        return { attempt, initial, final, assignment, delivery, evaluation, response };
      }),
  );
  return {
    session,
    plans,
    attempts,
    clientEvents: inArrivalOrder(await many(StoredClientEvent, 'clientEvents')),
    serverEvents: (await many(ServerEvent, 'serverEvents')).sort((a, b) => a.serverSequence - b.serverSequence),
  };
}

export type SessionData = Awaited<ReturnType<typeof readSession>>;

export async function readContent(db: Firestore, studyId: string, version: string): Promise<StudyBundle> {
  const stored = await versions.get(db, [studyId, version]);
  if (!stored) throw new Error(`Study ${studyId} has no version ${version}.`);
  return StudyBundle.parse({
    config: stored.config,
    texts: stored.texts,
    questions: await Promise.all(stored.questionIds.map((id) => questions.get(db, [studyId, version, id]))),
    challenges: await Promise.all(stored.challengeIds.map((id) => challenges.get(db, [studyId, version, id]))),
  });
}
