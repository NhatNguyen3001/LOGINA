import type { DocumentReference, DocumentSnapshot, Firestore, Transaction } from 'firebase-admin/firestore';
import { AppError } from '../tx.js';

export const WRITE_BUDGET = 450;
export class ReadAfterWrite extends Error {}
export class WriteBudgetExceeded extends Error {}

/** A Transaction that enforces reads before writes and the write budget. Throwing aborts the commit. */
export class StudyTx {
  private writes = 0;
  constructor(private readonly raw: Transaction) {}

  get writeCount(): number {
    return this.writes;
  }

  async get(ref: DocumentReference): Promise<DocumentSnapshot> {
    if (this.writes > 0) throw new ReadAfterWrite(`read of ${ref.path} after a write`);
    return this.raw.get(ref);
  }

  async getAll(...refs: DocumentReference[]): Promise<DocumentSnapshot[]> {
    if (this.writes > 0) throw new ReadAfterWrite('getAll after a write');
    return refs.length === 0 ? [] : this.raw.getAll(...refs);
  }

  create(ref: DocumentReference, data: object): void {
    this.count();
    this.raw.create(ref, data);
  }

  set(ref: DocumentReference, data: object): void {
    this.count();
    this.raw.set(ref, data);
  }

  update(ref: DocumentReference, data: Record<string, unknown>): void {
    this.count();
    this.raw.update(ref, data);
  }

  private count(): void {
    if (this.writes >= WRITE_BUDGET) throw new WriteBudgetExceeded(`more than ${WRITE_BUDGET} writes`);
    this.writes += 1;
  }
}

/** Write-once failures only surface when the transaction commits, so they are mapped here, not in the repositories. */
export async function runStudyTx<T>(db: Firestore, fn: (tx: StudyTx) => Promise<T>): Promise<T> {
  try {
    return await db.runTransaction((raw) => fn(new StudyTx(raw)));
  } catch (err) {
    if ((err as { code?: unknown }).code === 6) throw new AppError('ALREADY_EXISTS', 409, 'A write-once document already exists.');
    throw err;
  }
}
