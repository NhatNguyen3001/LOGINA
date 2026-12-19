import { getApps, initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { StudyIdentityLost } from './study-api';

export function createStudyAuth() {
  let pending: Promise<string> | undefined;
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
        const user = studyAuth.currentUser ?? (await signInAnonymously(studyAuth)).user;
        if (!user.isAnonymous) throw new StudyIdentityLost();
        return user.getIdToken();
      })().finally(() => { pending = undefined; });
    },
    async renewToken() {
      const studyAuth = auth();
      const user = studyAuth.currentUser;
      if (!user?.isAnonymous) throw new StudyIdentityLost();
      try {
        await user.getIdToken(true);
      } catch {
        throw new StudyIdentityLost();
      }
      if (studyAuth.currentUser?.uid !== user.uid) throw new StudyIdentityLost();
    },
  };
}
