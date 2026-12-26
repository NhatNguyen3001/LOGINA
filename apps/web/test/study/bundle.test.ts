import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';

it('F-02.8 builds Study without gallery, fake, synthetic fixtures or Education', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'logina-study-'));
  try {
    execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--mode', 'study', '--sourcemap', '--outDir', directory], {
      env: { ...process.env, NODE_ENV: 'production', VITE_APP_MODE: 'study', VITE_STUDY_FAKE_API: 'true' },
      stdio: 'pipe',
    });
    const assets = join(directory, 'assets');
    const files = await readdir(assets);
    const sources: string[] = [];
    let gzipBytes = 0;
    for (const file of files) {
      if (file.endsWith('.js')) {
        const code = await readFile(join(assets, file), 'utf8');
        expect(code).not.toMatch(/\[THỬ NGHIỆM\]|sse_01JFSYNTHET1C/);
        gzipBytes += gzipSync(code).byteLength;
      }
      if (file.endsWith('.js.map')) {
        const map = JSON.parse(await readFile(join(assets, file), 'utf8')) as { sources: string[] };
        sources.push(...map.sources);
      }
    }
    expect(sources.some((file) => file.endsWith('/study-main.tsx'))).toBe(true);
    expect(sources.filter((file) => /education-main|features\/study\/(dev|api\/fake)\//.test(file))).toEqual([]);
    expect(gzipBytes, 'F-10.5 Study JavaScript gzip budget').toBeLessThan(250_000);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 25_000);
