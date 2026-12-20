import type { DocumentReference, Firestore } from 'firebase-admin/firestore';
import { DELETION_TARGETS } from './deletion-targets.js';
import * as paths from './paths.js';

/** Removes everything a session owns. Used by withdrawal and retention; safe to run again. */

export interface DeletionDeps {
  db: Firestore;
  identityDb: Firestore;
  /** Removes the participant's sign-in. Must succeed for a user that is already gone. */
  deleteAuthUser: (uid: string) => Promise<void>;
}

export type TargetResult = 'PENDING' | 'DELETED' | 'VERIFIED_EMPTY' | 'FAILED';

/** Deletes everything below a document but not the document, and names the collections that held something. */
async function deleteBelow(db: Firestore, ref: DocumentReference): Promise<Set<string>> {
  const emptied = new Set<string>();
  const writer = db.bulkWriter();
  writer.onWriteResult((deleted) => void emptied.add(deleted.parent.id));
  try {
    for (const collection of await ref.listCollections()) await db.recursiveDelete(collection, writer);
  } finally {
    await writer.close();
  }
  return emptied;
}

/**
 * The session tree first, then the sign-in, then the identity document and last the session document:
 * an interrupted run can still find what is left, because the last two are what lead to it.
 */
export async function deleteSession({ db, identityDb, deleteAuthUser }: DeletionDeps, sessionId: string): Promise<Record<string, TargetResult>> {
  const results: Record<string, TargetResult> = Object.fromEntries([...DELETION_TARGETS, 'authUser'].map((t) => [t, 'PENDING']));
  const session = db.doc(paths.session(sessionId));
  let step = 'studySessions';
  try {
    const emptied = await deleteBelow(db, session);
    for (const target of DELETION_TARGETS) if (target !== 'studySessions' && target !== 'sessionIdentities') results[target] = 'VERIFIED_EMPTY';
    for (const target of emptied) results[target] = 'DELETED';
    const left = await session.listCollections();
    for (const { id } of left) results[id] = 'FAILED';
    if (left.length > 0) return results;

    step = 'authUser';
    const identities = (await identityDb.collection('sessionIdentities').where('sessionId', '==', sessionId).get()).docs;
    let removed = 0;
    for (const identity of identities) {
      const uid = identity.get('uid') as string;
      // One sign-in may carry a session in another study: it goes with the last of them.
      const uses = (await identityDb.collection('sessionIdentities').where('uid', '==', uid).get()).docs;
      if (uses.some((d) => d.get('sessionId') !== sessionId)) continue;
      await deleteAuthUser(uid);
      removed++;
    }
    results.authUser = removed > 0 ? 'DELETED' : 'VERIFIED_EMPTY';

    step = 'sessionIdentities';
    for (const identity of identities) await identity.ref.delete();
    results.sessionIdentities = identities.length > 0 ? 'DELETED' : 'VERIFIED_EMPTY';

    step = 'studySessions';
    const existed = (await session.get()).exists;
    await session.delete();
    results.studySessions = existed ? 'DELETED' : 'VERIFIED_EMPTY';
  } catch {
    results[step] = 'FAILED';
  }
  return results;
}
