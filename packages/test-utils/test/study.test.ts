import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { liveConfig, studyLiveConfig, type Env } from '../src/live.js';
import { gcloudSecretArgs, loadStudyTestEnv, signUpStudyUser, uniqueStudyId } from '../src/study-live.js';

const VALID: Env = {
  STUDY_TEST_PROJECT_ID: 'logina-research',
  STUDY_TEST_DATABASE_ID: 'study-test',
  STUDY_TEST_IDENTITY_DATABASE_ID: 'study-identity-test',
  STUDY_TEST_BUCKET: 'logina-research-test',
  STUDY_TEST_WEB_API_KEY: 'test-key',
  STUDY_TEST_KMS_KEY: 'projects/logina-research/locations/asia-southeast1/keyRings/study-test/cryptoKeys/study-code-key-test',
  STUDY_TEST_CODE_HMAC_SECRET: 'c2VjcmV0',
  STUDY_TEST_EXPORT_HMAC_SECRET: 'c2VjcmV0',
};

describe('study test helpers', () => {
  it('accepts the research test resources', () => {
    expect(studyLiveConfig(VALID)).toMatchObject({ projectId: 'logina-research', databaseId: 'study-test', bucket: 'logina-research-test' });
  });

  it('L-2.1 studyLiveConfig refuses project logina-dev', () => {
    expect(() => studyLiveConfig({ ...VALID, STUDY_TEST_PROJECT_ID: 'logina-dev' })).toThrow(/logina-dev/);
  });

  it('L-2.2 studyLiveConfig refuses database (default) and logina-test', () => {
    for (const db of ['(default)', 'logina-test', 'study-identity']) {
      expect(() => studyLiveConfig({ ...VALID, STUDY_TEST_DATABASE_ID: db })).toThrow(db);
    }
    expect(() => studyLiveConfig({ ...VALID, STUDY_TEST_IDENTITY_DATABASE_ID: '(default)' })).toThrow('(default)');
    expect(() => studyLiveConfig({ ...VALID, STUDY_TEST_IDENTITY_DATABASE_ID: 'study-identity' })).toThrow('study-identity');
    expect(() => studyLiveConfig({ ...VALID, STUDY_TEST_BUCKET: 'logina-research-content' })).toThrow('logina-research-content');
    expect(() => studyLiveConfig({ ...VALID, STUDY_TEST_KMS_KEY: VALID.STUDY_TEST_KMS_KEY!.replace('study-test/', 'study/') })).toThrow(/key ring/);
  });

  it('L-2.3 studyLiveConfig refuses a missing variable with its name in the message', () => {
    for (const name of Object.keys(VALID)) {
      expect(() => studyLiveConfig({ ...VALID, [name]: undefined })).toThrow(name);
    }
  });

  it('L-2.4 signUpStudyUser returns a uid and an ID token whose aud is logina-research', async () => {
    const { uid, idToken } = await signUpStudyUser();
    expect(uid).toMatch(/^\w{20,}$/);
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1]!, 'base64url').toString('utf8')) as { aud: string; sub: string };
    expect(payload.aud).toBe('logina-research');
    expect(payload.sub).toBe(uid);
  });

  it('L-2.5 hackathon liveConfig still returns logina-dev and logina-test', () => {
    expect(liveConfig({})).toMatchObject({ projectId: 'logina-dev', databaseId: 'logina-test' });
  });

  it('L-2.6 loadStudyTestEnv fills both secret values and keeps a variable that is already set', () => {
    const dir = mkdtempSync(join(tmpdir(), 'study-env-'));
    const file = join(dir, '.env.study');
    writeFileSync(
      file,
      [
        'STUDY_TEST_PROJECT_ID=logina-research',
        'STUDY_TEST_BUCKET=from-file',
        'GOOGLE_CLOUD_PROJECT=logina-research',
        'STUDY_TEST_CODE_HMAC_SECRET_NAME=projects/logina-research/secrets/study-code-hmac-key-test',
        'STUDY_TEST_EXPORT_HMAC_SECRET_NAME=projects/logina-research/secrets/study-export-hmac-key-test',
      ].join('\n'),
    );
    const env: Env = { STUDY_TEST_BUCKET: 'already-set' };
    const asked: string[] = [];
    loadStudyTestEnv({
      env,
      path: file,
      readSecret: (name) => {
        asked.push(name);
        return name.endsWith('study-code-hmac-key-test') ? 'Y29kZQ==\n' : 'ZXhwb3J0';
      },
    });
    expect(env.STUDY_TEST_CODE_HMAC_SECRET).toBe('Y29kZQ==');
    expect(env.STUDY_TEST_EXPORT_HMAC_SECRET).toBe('ZXhwb3J0');
    expect(env.STUDY_TEST_PROJECT_ID).toBe('logina-research');
    expect(env.STUDY_TEST_BUCKET).toBe('already-set');
    expect(env.GOOGLE_CLOUD_PROJECT).toBeUndefined();
    expect(asked).toHaveLength(2);
  });

  it('loadStudyTestEnv does nothing on a machine without .env.study', () => {
    const env: Env = {};
    loadStudyTestEnv({ env, path: join(tmpdir(), 'no-such-dir', '.env.study'), readSecret: () => { throw new Error('must not be called'); } });
    expect(env).toEqual({});
  });

  it('gcloudSecretArgs splits a full secret name into secret and project', () => {
    expect(gcloudSecretArgs('projects/logina-research/secrets/study-code-hmac-key-test')).toEqual([
      'secrets', 'versions', 'access', 'latest', '--secret=study-code-hmac-key-test', '--project=logina-research',
    ]);
    expect(gcloudSecretArgs('study-code-hmac-key-test')).toEqual(['secrets', 'versions', 'access', 'latest', '--secret=study-code-hmac-key-test']);
  });

  it('uniqueStudyId is test- plus 10 lowercase letters', () => {
    const a = uniqueStudyId();
    expect(a).toMatch(/^test-[a-z]{10}$/);
    expect(uniqueStudyId()).not.toBe(a);
  });
});
