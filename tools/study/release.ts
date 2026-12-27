import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { STUDY_CONTRACTS_VERSION } from '@logina/contracts/study/internal';
import { versions } from '@logina/db/study';
import { connect, fail, need } from './custodian.js';

/**
 * The two release steps of tools/deploy-study.sh, both given the API's env as the script sets it:
 * `check --dist <dir>` refuses a web build that still holds unapproved text; `write` records what was released.
 */

type ApiEnv = Record<string, string | undefined>;

/** `A=1,B=2`, the form `gcloud run deploy --set-env-vars` takes. */
export const parseApiEnv = (line: string): ApiEnv =>
  Object.fromEntries(line.split(',').map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]));

/** The build may hold the text as it is or with \u escapes. */
const forms = (text: string) => [text, text.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)];

/** What stops a release, one line per file and marker. */
export function unapprovedText(dist: string, apiEnv: ApiEnv): string[] {
  const markers = ['[CHỜ DUYỆT]', ...(apiEnv.STUDY_ALLOW_SYNTHETIC === 'true' ? [] : ['[THỬ NGHIỆM]'])];
  const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && /\.(html|js|css|json|txt|webmanifest)$/.test(entry.name));
  if (files.length === 0) throw new Error(`No web build in ${dist}.`);
  return files.flatMap((entry) => {
    const text = readFileSync(join(entry.parentPath, entry.name), 'utf8').normalize('NFC').toLowerCase();
    return markers.filter((marker) => forms(marker).some((form) => text.includes(form.toLowerCase()))).map((marker) => `${entry.name} contains ${marker}`);
  });
}

export interface Release {
  releasedAt: string;
  commit: string;
  images: { api: string; worker: string };
  studyVersion: string;
  contractsVersion: string;
  metricVersion: string;
  approvedBy: string;
}

/** The repository is public: a name or a role, never an address. */
export function approver(value: string | undefined): string {
  const name = need('--approved-by', value).trim();
  if (!name || name.includes('@')) throw new Error('--approved-by takes a name or a role, not an email address.');
  return name;
}

/** One file per release; a second one on the same day gets a number, so none is ever overwritten. */
export function writeManifest(dir: string, release: Release): string {
  const digest = /^sha256:[0-9a-f]{64}$/;
  for (const [name, value] of Object.entries(release.images)) if (!digest.test(value)) throw new Error(`The ${name} image has no digest.`);
  mkdirSync(dir, { recursive: true });
  const day = release.releasedAt.slice(0, 10);
  let path = join(dir, `${day}.json`);
  for (let n = 2; existsSync(path); n++) path = join(dir, `${day}-${n}.json`);
  writeFileSync(path, `${JSON.stringify(release, null, 2)}\n`, { flag: 'wx' });
  return path;
}

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      'api-env': { type: 'string' },
      dist: { type: 'string' },
      commit: { type: 'string' },
      'api-digest': { type: 'string' },
      'worker-digest': { type: 'string' },
      'approved-by': { type: 'string' },
    },
  });
  const apiEnv = parseApiEnv(need('--api-env', values['api-env']));
  const approvedBy = approver(values['approved-by']);
  if (positionals[0] === 'check') {
    const problems = unapprovedText(need('--dist', values.dist), apiEnv);
    if (problems.length > 0) throw new Error(`Refusing to release:\n  ${problems.join('\n  ')}`);
    console.log('The web build holds no unapproved text.');
    return;
  }
  if (positionals[0] !== 'write') throw new Error('Pass check or write.');
  const studyVersion = need('STUDY_ACTIVE_VERSION', apiEnv.STUDY_ACTIVE_VERSION);
  const stored = await versions.get(connect(apiEnv).db, [need('STUDY_ID', apiEnv.STUDY_ID), studyVersion]);
  if (!stored) throw new Error(`Study version ${studyVersion} is not imported.`);
  const path = writeManifest('infra/study/releases', {
    releasedAt: new Date().toISOString(),
    commit: need('--commit', values.commit),
    images: { api: need('--api-digest', values['api-digest']), worker: need('--worker-digest', values['worker-digest']) },
    studyVersion,
    contractsVersion: STUDY_CONTRACTS_VERSION,
    metricVersion: stored.config.versions.metrics,
    approvedBy,
  });
  console.log(`Release written to ${path}. Commit it to study.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch(fail);
