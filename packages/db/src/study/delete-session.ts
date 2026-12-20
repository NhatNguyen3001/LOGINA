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

const PAGE = 400;

/** Documents below a reference, children before their parents. Missing parents of subcollections are walked too. */
async function below(ref: DocumentReference): Promise<Array<{ target: string; ref: DocumentReference }>> {
  const found: Array<{ target: string; ref: DocumentReference }> = [];
  for (const collection of await ref.listCollections()) {
    for (const child of await collection.listDocuments()) {
      found.push(...(await below(child)), { target: collection.id, ref: child });
    }
  }
  return found;
}

async function deleteAll(db: Firestore, refs: DocumentReference[]): Promise<void> {
  for (let start = 0; start < refs.length; start += PAGE) {
    const batch = db.batch();
    for (const ref of refs.slice(start, start + PAGE)) batch.delete(ref);
    await batch.commit();
  }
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
    const tree = await below(session);
    const inTree = new Set([...DELETION_TARGETS.filter((t) => t !== 'studySessions' && t !== 'sessionIdentities'), ...tree.map((d) => d.target)]);
    for (const target of inTree) results[target] = 'VERIFIED_EMPTY';
    for (const { target } of tree) results[target] = 'PENDING';
    await deleteAll(db, tree.map((d) => d.ref));
    const left = new Set((await below(session)).map((d) => d.target));
    for (const { target } of tree) results[target] = left.has(target) ? 'FAILED' : 'DELETED';
    if (left.size > 0) return results;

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
    await deleteAll(identityDb, identities.map((d) => d.ref));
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
