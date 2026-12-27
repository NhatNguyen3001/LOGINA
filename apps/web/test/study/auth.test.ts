import { beforeEach, expect, it, vi } from 'vitest';
import { createStudyAuth } from '@/features/study/api/auth';

const { auth, signIn } = vi.hoisted(() => ({
  auth: { authStateReady: vi.fn(async () => {}), currentUser: null as ReturnType<typeof anonymous> | null },
  signIn: vi.fn(),
}));
vi.mock('firebase/app', () => ({ getApps: () => [{ name: 'study' }] }));
vi.mock('firebase/auth', () => ({ getAuth: () => auth, signInAnonymously: signIn }));

function anonymous(uid: string) {
  return { uid, isAnonymous: true, getIdToken: vi.fn(async () => 'synthetic-token') };
}

beforeEach(() => {
  auth.currentUser = anonymous('synthetic-original');
  signIn.mockReset().mockImplementation(async () => {
    const user = anonymous('synthetic-replacement');
    auth.currentUser = user;
    return { user };
  });
});

it('F-08.7 rejects a replacement identity between the first request and a 401 renewal', async () => {
  const study = createStudyAuth();
  await study.getToken();
  const replacement = anonymous('synthetic-replacement');
  auth.currentUser = replacement;
  await expect(study.renewToken()).rejects.toMatchObject({ name: 'StudyIdentityLost' });
  await expect(study.getToken()).rejects.toMatchObject({ name: 'StudyIdentityLost' });
  expect(replacement.getIdToken).not.toHaveBeenCalled();
});

it('F-08.7 a disappeared identity does not silently start a new session', async () => {
  const study = createStudyAuth();
  await study.getToken();
  auth.currentUser = null;
  await expect(study.getToken()).rejects.toMatchObject({ name: 'StudyIdentityLost' });
  expect(signIn).not.toHaveBeenCalled();
});

it('F-08.7 a network failure at Google is retried and does not lose the identity', async () => {
  const study = createStudyAuth();
  await study.getToken();
  const offline = Object.assign(new Error('offline'), { code: 'auth/network-request-failed' });
  auth.currentUser!.getIdToken.mockRejectedValueOnce(offline).mockRejectedValueOnce(offline);
  await expect(study.renewToken()).rejects.toBeInstanceOf(TypeError);
  await expect(study.getToken()).rejects.toBeInstanceOf(TypeError);
  await expect(study.renewToken()).resolves.toBeUndefined();
  auth.currentUser!.getIdToken.mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 'auth/user-token-expired' }));
  await expect(study.renewToken()).rejects.toMatchObject({ name: 'StudyIdentityLost' });
});
