import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const script = read('tools/deploy-study.sh');
const lines = script.split('\n');
const lineOf = (pattern: RegExp) => lines.findIndex((line) => pattern.test(line));
const commands = lines.filter((line) => !line.trimStart().startsWith('#'));

interface HostingHeader {
  source?: string;
  regex?: string;
  headers: { key: string; value: string }[];
}
interface Hosting {
  site: string;
  public: string;
  headers: HostingHeader[];
  rewrites: { source: string; run?: { serviceId: string; region: string }; destination?: string }[];
}
const firebase = JSON.parse(read('firebase.study.json')) as { hosting: Hosting; firestore: { database: string }[] };
const hosting = firebase.hosting;

/** The header values Hosting would send for a path, in config order (later rules win on the same key). */
function headersFor(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rule of hosting.headers) {
    const glob = rule.source && new RegExp(`^${rule.source.replace(/\*\*/g, '.*').replace(/(?<!\.)\*/g, '[^/]*')}$`);
    const matches = rule.regex ? new RegExp(rule.regex).test(path) : glob ? glob.test(path) : false;
    if (matches) for (const { key, value } of rule.headers) out[key.toLowerCase()] = value;
  }
  return out;
}
const csp = headersFor('/study')['content-security-policy'] ?? '';
const directive = (name: string) => csp.split(';').map((d) => d.trim().split(/\s+/)).find(([n]) => n === name)?.slice(1) ?? [];

describe('deploy-study.sh guards (L-4)', () => {
  it('L-4 refuses any project but logina-research, any branch but study and a dirty tree before any cloud call', () => {
    const firstCloud = lineOf(/^\s*(gcloud|firebase|pnpm) /);
    const projectGuard = lineOf(/"\$P" != "logina-research"/);
    const branchGuard = lineOf(/!= "study"/);
    const treeGuard = lineOf(/git status --porcelain/);
    for (const guard of [projectGuard, branchGuard, treeGuard]) {
      expect(guard).toBeGreaterThan(-1);
      expect(guard).toBeLessThan(firstCloud);
    }
    expect(script).toContain('set -euo pipefail');
  });

  it('L-4 runs pnpm check before building anything', () => {
    expect(lineOf(/^pnpm check$/)).toBeGreaterThan(-1);
    expect(lineOf(/^pnpm check$/)).toBeLessThan(lineOf(/gcloud builds submit/));
  });

  it('L-4 refuses a web env that is not the study project', () => {
    expect(script).toContain('apps/web/.env.study');
    expect(lineOf(/VITE_FIREBASE_PROJECT_ID/)).toBeLessThan(lineOf(/^\s*(gcloud|firebase|pnpm) /));
  });

  it('L-4 never touches logina-dev and never reuses the hackathon deploy', () => {
    for (const line of commands) {
      expect(line).not.toContain('logina-dev');
      expect(line).not.toContain('deploy-dev');
    }
  });

  it('L-4 passes the project explicitly to every gcloud and firebase command', () => {
    for (const line of commands.filter((l) => /^\s*(if !? ?)?(gcloud|firebase) /.test(l) || /\$\((gcloud|firebase) /.test(l))) {
      expect(line).toMatch(/--project "?\$P"?/);
    }
  });
});

describe('deploy-study.sh deploy (L-4)', () => {
  it('L-4 builds api and worker images into the study registry from the repo root', () => {
    expect(script).toMatch(/REG=\$R-docker\.pkg\.dev\/\$P\/study/);
    expect(script).toMatch(/gcloud builds submit .*--config apps\/api\/cloudbuild\.yaml .*_IMAGE="?\$REG\/api.* \.$/m);
    expect(script).toMatch(/gcloud builds submit .*--config apps\/worker\/cloudbuild\.yaml .*_IMAGE="?\$REG\/worker.* \.$/m);
  });

  it('L-4 deploys a private worker as study-worker and a public api as study-api, worker first', () => {
    const worker = lines.slice(lineOf(/gcloud run deploy study-worker/), lineOf(/gcloud run deploy study-worker/) + 4).join(' ');
    const api = lines.slice(lineOf(/gcloud run deploy study-api/), lineOf(/gcloud run deploy study-api/) + 4).join(' ');
    expect(lineOf(/gcloud run deploy study-worker/)).toBeGreaterThan(-1);
    expect(lineOf(/gcloud run deploy study-worker/)).toBeLessThan(lineOf(/gcloud run deploy study-api/));
    expect(worker).toContain('--no-allow-unauthenticated');
    expect(worker).toContain('study-worker@$P.iam.gserviceaccount.com');
    expect(api).toContain('--allow-unauthenticated');
    expect(api).toContain('study-api@$P.iam.gserviceaccount.com');
    expect(api).toContain('--set-secrets "STUDY_CODE_HMAC_SECRET=study-code-hmac-key:latest"');
  });

  it('L-4 worker env holds only the four worker keys', () => {
    const env = script.match(/^WORKER_ENV="([^"]+)"/m)?.[1] ?? '';
    expect(env.split(',').map((kv) => kv.split('=')[0])).toEqual(['APP_MODE', 'STUDY_PROJECT_ID', 'STUDY_DATABASE_ID', 'STUDY_ID', 'BUILD_SHA']);
  });

  it('L-4 api env is the staging configuration with collection closed', () => {
    const env = [...script.matchAll(/^API_ENV="(?:\$API_ENV,)?([^"]+)"/gm)].map((m) => m[1]).join(',');
    for (const kv of [
      'APP_MODE=study',
      'STUDY_PROJECT_ID=$P',
      'STUDY_DATABASE_ID=(default)',
      'STUDY_IDENTITY_DATABASE_ID=study-identity',
      'STUDY_ID=logina-study',
      'STUDY_ACTIVE_VERSION=synthetic-2026-12-v1',
      'STUDY_COLLECTION_ENABLED=false',
      'STUDY_ALLOW_SYNTHETIC=true',
      'STUDY_CONTENT_BUCKET=$P-content',
      'STUDY_CODE_KMS_KEY=projects/$P/locations/$R/keyRings/study/cryptoKeys/study-code-key',
      'BUILD_SHA=$SHA',
    ]) {
      expect(env.split(',')).toContain(kv);
    }
    expect(script).not.toContain('STUDY_COLLECTION_ENABLED=true');
  });

  it('L-4 lets only study-scheduler invoke the worker and keeps one hourly sweep job with OIDC', () => {
    expect(script).toMatch(/gcloud run services add-iam-policy-binding study-worker .*study-scheduler@\$P\.iam\.gserviceaccount\.com"? .*roles\/run\.invoker/);
    expect(script).toMatch(/gcloud scheduler jobs describe study-expiry-sweep/);
    for (const verb of ['create', 'update']) {
      const job = lines.slice(lineOf(new RegExp(`gcloud scheduler jobs ${verb} http study-expiry-sweep`))).slice(0, 3).join(' ');
      expect(job).toContain('--schedule="0 * * * *"');
      expect(job).toContain('--uri="$WORKER_URL/internal/study/sweep-expired"');
      expect(job).toContain('--oidc-service-account-email=study-scheduler@$P.iam.gserviceaccount.com');
      expect(job).toContain('--oidc-token-audience="$WORKER_URL"');
    }
  });

  it('L-4 builds the web in study mode against the real API, stamped with the commit', () => {
    expect(script).toMatch(/VITE_BUILD_SHA=\$SHA VITE_STUDY_FAKE_API=false .*vite build --mode study/);
  });

  it('L-4 deploys Hosting and Firestore with firebase.study.json, then runs the smoke test on the site', () => {
    expect(script).toContain('firebase deploy --config firebase.study.json --only hosting,firestore --project "$P"');
    expect(lineOf(/pnpm study:smoke --base-url "https:\/\/\$P\.web\.app"/)).toBeGreaterThan(lineOf(/firebase deploy/));
    expect(script).toMatch(/STUDY_WEB_API_KEY=/);
  });
});

describe('deploy-study.sh --release (L-6)', () => {
  it('L-6 checks the web build before anything is deployed and records the release after the smoke test', () => {
    const build = lineOf(/vite build --mode study/);
    const check = lineOf(/pnpm study:release check .*--dist apps\/web\/dist/);
    expect(check).toBeGreaterThan(build);
    expect(check).toBeLessThan(lineOf(/^\s*(gcloud|firebase) /));
    expect(lineOf(/pnpm study:release write/)).toBeGreaterThan(lineOf(/pnpm study:smoke/));
    for (const step of [check, lineOf(/pnpm study:release write/)]) {
      expect(lines[step]).toContain('--api-env "$API_ENV" --approved-by "$APPROVED_BY"');
      expect(lines.slice(0, step).reverse().find((line) => /^(if|fi)/.test(line))).toBe('if [ "$RELEASE" = true ]; then');
    }
  });

  it('L-6 refuses a release without an approver and an argument it does not know, before any other step', () => {
    const run = (...args: string[]) => spawnSync('bash', ['tools/deploy-study.sh', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, P: 'nowhere' } });
    expect(run('--release').stderr).toContain('--release needs --approved-by');
    expect(run('--approved-by', 'Lead').stderr).toContain('--approved-by goes with --release');
    expect(run('--relase').stderr).toContain("Unknown argument '--relase'");
    // A complete pair goes on to the next guard, which this project name never passes.
    const complete = run('--release', '--approved-by', 'Lead');
    expect([complete.status, complete.stderr]).toEqual([1, expect.stringContaining("not 'nowhere'")]);
  });
});

describe('firebase.study.json Hosting (L-4)', () => {
  it('L-4 serves the web build on site logina-research', () => {
    expect(hosting.site).toBe('logina-research');
    expect(hosting.public).toBe('apps/web/dist');
  });

  it('L-4 rewrites /api/** to study-api in asia-southeast1, then falls back to index.html', () => {
    expect(hosting.rewrites).toEqual([
      { source: '/api/**', run: { serviceId: 'study-api', region: 'asia-southeast1' } },
      { source: '**', destination: '/index.html' },
    ]);
  });

  it('L-4 never caches index.html or any SPA route, and caches hashed assets for good', () => {
    for (const path of ['/', '/index.html', '/study', '/study/task', '/privacy', '/a', '/assetsx']) {
      expect(headersFor(path)['cache-control']).toBe('no-store');
    }
    expect(headersFor('/assets/index-abc123.js')['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(headersFor('/api/v1/health')['cache-control']).toBeUndefined();
  });

  it('L-4 sends no-referrer and the CSP on every page', () => {
    for (const path of ['/', '/study', '/assets/index-abc123.js']) {
      expect(headersFor(path)['referrer-policy']).toBe('no-referrer');
      expect(headersFor(path)['content-security-policy']).toBe(csp);
    }
    expect(headersFor('/study')['x-content-type-options']).toBe('nosniff');
  });

  it('L-4 CSP loads code only from the site itself: no third-party scripts, styles, fonts or frames', () => {
    expect(directive('default-src')).toEqual(["'self'"]);
    expect(directive('script-src').filter((s) => !s.startsWith("'sha256-"))).toEqual(["'self'"]);
    expect(directive('style-src').every((s) => s === "'self'" || s === "'unsafe-inline'")).toBe(true);
    expect(directive('font-src')).toEqual(["'self'"]);
    expect(directive('frame-src')).toEqual(["'none'"]);
    expect(directive('frame-ancestors')).toEqual(["'none'"]);
    expect(directive('object-src')).toEqual(["'none'"]);
    expect(directive('base-uri')).toEqual(["'self'"]);
    expect(directive('form-action')).toEqual(["'self'"]);
  });

  it('L-4 CSP connects only to the site and Firebase anonymous auth, and shows images only from the site and signed URLs', () => {
    expect(directive('connect-src')).toEqual(["'self'", 'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com']);
    expect(directive('img-src')).toEqual(["'self'", 'data:', 'blob:', 'https://storage.googleapis.com']);
  });

  it('L-4 CSP allows exactly the inline scripts of apps/web/index.html, by hash', () => {
    const inline = [...read('apps/web/index.html').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    const hashes = inline.map((body) => `'sha256-${createHash('sha256').update(body).digest('base64')}'`);
    expect(directive('script-src').filter((s) => s.startsWith("'sha256-"))).toEqual(hashes);
  });

  it('L-4 keeps the four study databases and deploys no storage rules', () => {
    expect(firebase.firestore.map((f) => f.database)).toEqual(['(default)', 'study-identity', 'study-test', 'study-identity-test']);
    expect('storage' in firebase).toBe(false);
  });
});
