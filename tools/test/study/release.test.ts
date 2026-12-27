import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approver, parseApiEnv, unapprovedText, writeManifest } from '../../study/release.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'study-release-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<html></html>');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const asset = (text: string) => writeFileSync(join(dir, 'assets/index-abc.js'), text);

const synthetic = { STUDY_ALLOW_SYNTHETIC: 'true' };
const real = { STUDY_ALLOW_SYNTHETIC: 'false' };

describe('study release (L-6)', () => {
  it('L-6 refuses a web build with the unapproved privacy text, plain or escaped', () => {
    asset('const a="Quyền riêng tư"');
    expect(unapprovedText(dir, synthetic)).toEqual([]);
    for (const text of ['x="[CHỜ DUYỆT]"', String.raw`x="[CH\u1EDC DUY\u1EC6T]"`, 'x="[CHỜ DUYỆT]"'.normalize('NFD')]) {
      asset(text);
      expect(unapprovedText(dir, synthetic)).toEqual(['index-abc.js contains [CHỜ DUYỆT]']);
    }
  });

  it('L-6 refuses synthetic text only where synthetic runs are not allowed', () => {
    asset('x="[THỬ NGHIỆM] a"');
    expect(unapprovedText(dir, synthetic)).toEqual([]);
    expect(unapprovedText(dir, real)).toEqual(['index-abc.js contains [THỬ NGHIỆM]']);
    expect(unapprovedText(dir, {})).toHaveLength(1);
  });

  it('L-6 refuses a folder without a web build', () => {
    rmSync(join(dir, 'index.html'));
    expect(() => unapprovedText(dir, synthetic)).toThrow('No web build');
  });

  it('L-6 the manifest names what runs and never overwrites an earlier one', () => {
    const digest = `sha256:${'a'.repeat(64)}`;
    const release = {
      releasedAt: '2026-12-27T01:00:00.000Z',
      commit: 'abc1234',
      images: { api: digest, worker: digest },
      studyVersion: 'v1',
      contractsVersion: '0.4.0',
      metricVersion: 'm1',
      approvedBy: 'Lead',
    };
    const out = join(dir, 'releases');
    const first = writeManifest(out, release);
    writeManifest(out, { ...release, commit: 'def5678' });
    expect(readdirSync(out).sort()).toEqual(['2026-12-27-2.json', '2026-12-27.json']);
    expect(JSON.parse(readFileSync(first, 'utf8'))).toEqual(release);
    expect(() => writeManifest(out, { ...release, images: { api: '', worker: digest } })).toThrow('api image has no digest');
  });

  it('L-6 reads the env line of the deploy script, and takes a name but never an address as approver', () => {
    expect(parseApiEnv('A=1,STUDY_DATABASE_ID=(default)')).toEqual({ A: '1', STUDY_DATABASE_ID: '(default)' });
    expect(approver(' Lead ')).toBe('Lead');
    expect(() => approver('a@example.test')).toThrow('not an email');
    expect(() => approver(undefined)).toThrow('--approved-by is required');
  });
});

describe('alert policies (L-6)', () => {
  const folder = fileURLToPath(new URL('../../../infra/study/alerts/', import.meta.url));
  it('L-6 the four policies are valid JSON, enabled, and carry no address', () => {
    const files = readdirSync(folder).sort();
    expect(files).toEqual(['api-errors.json', 'api-latency.json', 'firestore-errors.json', 'sweeper.json']);
    for (const file of files) {
      const text = readFileSync(join(folder, file), 'utf8');
      const policy = JSON.parse(text) as { enabled: boolean; conditions: unknown[]; notificationChannels?: unknown };
      expect(policy.enabled).toBe(true);
      expect(policy.conditions.length).toBeGreaterThan(0);
      expect(policy.notificationChannels).toBeUndefined();
      expect(text).not.toContain('@');
    }
  });
});
