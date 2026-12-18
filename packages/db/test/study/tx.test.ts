import { describe, expect, it } from 'vitest';
import { ReadAfterWrite, runStudyTx, WriteBudgetExceeded } from '../../src/study/index.js';
import { withStudySession } from './helpers.js';

describe('StudyTx', () => {
  const study = withStudySession();
  const doc = (n: number) => study.db.doc(`studySessions/${study.sessionId}/operations/budget-${n}`);

  it('B-02.2 StudyTx throws ReadAfterWrite on a read after a write', async () => {
    await expect(
      runStudyTx(study.db, async (tx) => {
        tx.set(doc(1), { n: 1 });
        await tx.get(doc(2));
      }),
    ).rejects.toBeInstanceOf(ReadAfterWrite);
    await expect(
      runStudyTx(study.db, async (tx) => {
        tx.set(doc(1), { n: 1 });
        await tx.getAll(doc(2), doc(3));
      }),
    ).rejects.toBeInstanceOf(ReadAfterWrite);
    expect((await doc(1).get()).exists).toBe(false);
  });

  it('B-02.3 StudyTx throws WriteBudgetExceeded at 451 writes and commits nothing', async () => {
    let written = 0;
    await expect(
      runStudyTx(study.db, async (tx) => {
        for (let n = 1; n <= 451; n++) {
          tx.create(doc(n), { n });
          written = tx.writeCount;
        }
      }),
    ).rejects.toBeInstanceOf(WriteBudgetExceeded);
    expect(written).toBe(450);
    const found = await study.db.getAll(doc(1), doc(450), doc(451));
    expect(found.map((snapshot) => snapshot.exists)).toEqual([false, false, false]);
  });
});
