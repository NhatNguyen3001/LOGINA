import { getApps, initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { StudyIdentityLost } from './study-api';

const transient = new Set(['auth/network-request-failed', 'auth/internal-error', 'auth/too-many-requests']);

/** Google could not be reached or is busy, so the identity is still good. A TypeError makes callers retry. */
function retryable(error: unknown): never {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  throw typeof code === 'string' && transient.has(code) ? new TypeError(code, { cause: error }) : error;
}

export function createStudyAuth() {
  let pending: Promise<string> | undefined;
  let uid: string | undefined;
  const auth = () => getAuth(getApps().find(({ name }) => name === 'study') ?? initializeApp({
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  }, 'study'));

  return {
    getToken() {
      return pending ??= (async () => {
        const studyAuth = auth();
        await studyAuth.authStateReady();
        if (uid && studyAuth.currentUser?.uid !== uid) throw new StudyIdentityLost();
        const user = studyAuth.currentUser ?? (await signInAnonymously(studyAuth).catch(retryable)).user;
        if (!user.isAnonymous) throw new StudyIdentityLost();
        uid = user.uid;
        const token = await user.getIdToken().catch(retryable);
        if (studyAuth.currentUser?.uid !== uid) throw new StudyIdentityLost();
        return token;
      })().finally(() => { pending = undefined; });
    },
    async renewToken() {
      const studyAuth = auth();
      const user = studyAuth.currentUser;
      if (!user?.isAnonymous || user.uid !== uid) throw new StudyIdentityLost();
      try {
        await user.getIdToken(true).catch(retryable);
      } catch (error) {
        throw error instanceof TypeError ? error : new StudyIdentityLost();
      }
      if (studyAuth.currentUser?.uid !== user.uid) throw new StudyIdentityLost();
    },
  };
}
