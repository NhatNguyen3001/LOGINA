import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { StudyBundle } from '@logina/contracts/study/internal';
import { challenges, questions, runStudyTx, studies, studyAudit, versions } from '@logina/db/study';
import { checkBundle } from '@logina/domain/study';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { contentHashOf, inHashOrder } from '../../apps/api/src/study/content-cache.js';

/**
 * Custodian CLI: `pnpm study:import --file study.json --assets <dir> [--activate] [--approved-ref <ref>]
 * --operator <name> --confirm`. Without --confirm it is a dry run that writes nothing.
 */

const PROJECTS = ['logina-research'];
const TYPES: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };

export async function importStudy(
  argv: string[],
  env: Record<string, string | undefined>,
  log: (line: string) => void,
): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      file: { type: 'string' },
      assets: { type: 'string' },
      activate: { type: 'boolean', default: false },
      confirm: { type: 'boolean', default: false },
      operator: { type: 'string' },
      'approved-ref': { type: 'string' },
      'study-id': { type: 'string' },
    },
  });
  const need = (name: string, value: string | undefined) => {
    if (!value) throw new Error(`${name} is required.`);
    return value;
  };
  const projectId = need('STUDY_PROJECT_ID', env.STUDY_PROJECT_ID);
  if (!PROJECTS.includes(projectId)) throw new Error(`STUDY_PROJECT_ID ${projectId} is not an allowed study project.`);
  const databaseId = need('STUDY_DATABASE_ID', env.STUDY_DATABASE_ID);
  const bucketName = need('STUDY_CONTENT_BUCKET', env.STUDY_CONTENT_BUCKET);
  const assetsDir = need('--assets', values.assets);
  const operator = values.confirm ? need('--operator', values.operator) : (values.operator ?? '');

  // Everything that can be refused is checked before the first write.
  const raw = JSON.parse(readFileSync(need('--file', values.file), 'utf8'));
  if (values['study-id'] !== undefined) {
    if (!values['study-id'].startsWith('test-')) throw new Error('--study-id is for tests only and must start with test-.');
    raw.config.studyId = values['study-id'];
  }
  const bundle = inHashOrder(StudyBundle.parse(raw));
  const problems = checkBundle(bundle);
  if (problems.length > 0) throw new Error(`The bundle is not importable:\n  ${problems.join('\n  ')}`);
  const { config } = bundle;
  if (!config.isSynthetic && !values['approved-ref']) throw new Error('A non-synthetic bundle needs --approved-ref.');

  const objects = [...new Set(bundle.questions.flatMap((q) => q.evidence.flatMap((e) => ('assetUrl' in e ? [e.assetUrl] : []))))];
  const assets = objects.map((object) => {
    const path = join(assetsDir, basename(object));
    if (!existsSync(path)) throw new Error(`Asset file ${path} is missing (needed by ${object}).`);
    return { object, path };
  });

  const appName = `study-import-${projectId}`;
  const app =
    getApps().find((candidate) => candidate.name === appName) ??
    initializeApp({ credential: applicationDefault(), projectId }, appName);
  const db = getFirestore(app, databaseId);
  const bucket = getStorage(app).bucket(bucketName);
  const ids = [config.studyId, config.version] as [string, string];
  const contentHash = contentHashOf(bundle);
  const changed = (stored: { contentHash: string } | null) => {
    if (stored && stored.contentHash !== contentHash) {
      throw new Error(`Version ${config.version} already exists with different content. A content change is a new version.`);
    }
  };
  const existing = await versions.get(db, ids);
  changed(existing);

  const uploads: typeof assets = [];
  for (const asset of assets) {
    const file = bucket.file(asset.object);
    if (!(await file.exists())[0]) {
      uploads.push(asset);
      continue;
    }
    // Evidence of an imported version must never change under it.
    const [{ md5Hash }] = await file.getMetadata();
    if (md5Hash !== createHash('md5').update(readFileSync(asset.path)).digest('base64')) {
      throw new Error(`Object ${asset.object} already holds different bytes. Give the changed asset a new name.`);
    }
  }

  const counts = { questions: bundle.questions.length, challenges: bundle.challenges.length };
  log(`Study ${config.studyId}, version ${config.version}, content hash ${contentHash}`);
  log(existing ? 'The version is already imported: no content documents to write.' : `Documents: 1 version, ${counts.questions} questions, ${counts.challenges} challenges.`);
  log(`Assets to upload: ${uploads.map((asset) => asset.object).join(', ') || 'none'}`);
  if (values.activate) log(`Active version will be ${config.version}.`);
  if (!values.confirm) {
    log('Dry run: nothing written. Add --confirm --operator <name> to write.');
    return;
  }

  for (const asset of uploads) {
    await bucket.upload(asset.path, {
      destination: asset.object,
      resumable: false,
      contentType: TYPES[extname(asset.object)] ?? 'application/octet-stream',
    });
  }

  const now = new Date().toISOString();
  const written = await runStudyTx(db, async (tx) => {
    const stored = await versions.get(db, ids, tx);
    const study = await studies.get(db, [config.studyId], tx);
    changed(stored);
    if (!stored) {
      versions.create(tx, db, ids, {
        config,
        texts: bundle.texts,
        questionIds: bundle.questions.map((q) => q.questionId),
        challengeIds: bundle.challenges.map((c) => c.challengeId),
        contentHash,
        isSynthetic: config.isSynthetic,
        status: config.status,
        importedAt: now,
        importedBy: operator,
      });
      for (const q of bundle.questions) questions.create(tx, db, [...ids, q.questionId], q);
      for (const c of bundle.challenges) challenges.create(tx, db, [...ids, c.challengeId], c);
    }
    const activate = values.activate && study?.activeVersion !== config.version;
    if (activate) {
      studies.set(tx, db, [config.studyId], {
        studyId: config.studyId,
        activeVersion: config.version,
        createdAt: study?.createdAt ?? now,
      });
    }
    return { version: !stored, activate };
  });

  if (!written.version && !written.activate) return log('Done: no documents written.');
  const identityDatabaseId = env.STUDY_IDENTITY_DATABASE_ID;
  if (!identityDatabaseId) return log('Done. WARNING: no audit line written, because STUDY_IDENTITY_DATABASE_ID is not set.');
  const identityDb = getFirestore(app, identityDatabaseId);
  const reference = values['approved-ref'] ? ` approved-ref=${values['approved-ref']}` : '';
  await runStudyTx(identityDb, async (tx) =>
    studyAudit.create(tx, identityDb, [randomUUID()], {
      actor: operator,
      command: `study:import${reference}`,
      studyId: config.studyId,
      counts: written.version ? counts : { questions: 0, challenges: 0 },
      at: now,
    }),
  );
  log('Done.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  importStudy(process.argv.slice(2), process.env, console.log).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
