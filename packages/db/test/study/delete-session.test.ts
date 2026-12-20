import { studyFirestore, uniqueStudyId } from '@logina/test-utils';
import { describe, expect, it } from 'vitest';
import { newId } from '../../src/repos.js';
import { deleteSession, expireSession, runStudyTx, sessionIdentities, sessions } from '../../src/study/index.js';
import { minimalSession, NOW, withStudySession } from './helpers.js';

const context = withStudySession();

describe('deleteSession', () => {
  it('B-11.5 a sign-in another session still uses is kept until its last session goes', async () => {
    const { db, identityDb } = studyFirestore();
    const otherStudy = uniqueStudyId();
    const otherSession = newId('sse');
    context.cleanup.push(sessions.ref(db, otherSession), sessionIdentities.ref(identityDb, context.uid, otherStudy));
    await runStudyTx(identityDb, async (tx) =>
      sessionIdentities.create(tx, identityDb, [context.uid, otherStudy], {
        uid: context.uid,
        studyId: otherStudy,
        sessionId: otherSession,
        codeHmac: `hmac-${otherStudy}`,
        codeCiphertext: 'ciphertext',
        kmsKeyVersion: 'test',
        createdAt: NOW,
      }),
    );
    await runStudyTx(db, async (tx) => sessions.create(tx, db, [otherSession], minimalSession(otherStudy, otherSession)));
    const users: string[] = [];
    const deps = { db, identityDb, deleteAuthUser: async (uid: string) => void users.push(uid) };

    const first = await deleteSession(deps, context.sessionId);
    expect([first.authUser, first.sessionIdentities, first.studySessions, users]).toEqual(['VERIFIED_EMPTY', 'DELETED', 'DELETED', []]);
    const last = await deleteSession(deps, otherSession);
    expect([last.authUser, users]).toEqual(['DELETED', [context.uid]]);
  }, 60_000);
});

describe('expireSession', () => {
  it('B-05.10 an overdue blocked session is left to its withdrawal', async () => {
    const { db } = studyFirestore();
    const sessionId = newId('sse');
    context.cleanup.push(sessions.ref(db, sessionId));
    const session = { ...minimalSession(context.studyId, sessionId), status: 'ACTIVE' as const, stage: 'TASK' as const, expiresAt: NOW };
    await runStudyTx(db, async (tx) => sessions.create(tx, db, [sessionId], { ...session, dataUseGate: 'BLOCKED' }));
    const result = await expireSession(db, sessionId, new Date(Date.parse(NOW) + 1000), newId('ssv'));
    expect([result.ended, result.session?.status]).toEqual([false, 'ACTIVE']);
  });
});
