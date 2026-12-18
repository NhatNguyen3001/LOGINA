import type { DocumentReference, Firestore } from 'firebase-admin/firestore';
import type { z } from 'zod';
import { fromStored, toStored } from '../schemas.js';
import type { StudyTx } from '../tx.js';

/** A write-once repository: `create` only, so a second write fails the transaction. */
export interface Repo<T, I extends string[]> {
  ref(db: Firestore, ...ids: I): DocumentReference;
  get(db: Firestore, ids: I, tx?: StudyTx): Promise<T | null>;
  create(tx: StudyTx, db: Firestore, ids: I, value: T): void;
}

export interface MutableRepo<T, I extends string[]> extends Repo<T, I> {
  set(tx: StudyTx, db: Firestore, ids: I, value: T): void;
  /** Whole top-level fields only: never a dotted path built from content IDs. */
  update(tx: StudyTx, db: Firestore, ids: I, fields: Partial<T>): void;
}

export function writeOnceRepo<T, I extends string[]>(path: (...ids: I) => string, schema: z.ZodType<T>): Repo<T, I> {
  const ref = (db: Firestore, ...ids: I) => db.doc(path(...ids));
  return {
    ref,
    async get(db, ids, tx) {
      const snapshot = tx ? await tx.get(ref(db, ...ids)) : await ref(db, ...ids).get();
      return snapshot.exists ? schema.parse(fromStored(snapshot.data())) : null;
    },
    create(tx, db, ids, value) {
      tx.create(ref(db, ...ids), toStored(schema.parse(value)) as object);
    },
  };
}

export function mutableRepo<T extends object, I extends string[]>(
  path: (...ids: I) => string,
  schema: z.ZodType<T> & { partial(): z.ZodType },
): MutableRepo<T, I> {
  const base = writeOnceRepo<T, I>(path, schema);
  return {
    ...base,
    set(tx, db, ids, value) {
      tx.set(base.ref(db, ...ids), toStored(schema.parse(value)) as object);
    },
    update(tx, db, ids, fields) {
      tx.update(base.ref(db, ...ids), toStored(schema.partial().parse(fields)) as Record<string, unknown>);
    },
  };
}
