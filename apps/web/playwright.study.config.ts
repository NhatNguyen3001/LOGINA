import { defineConfig } from '@playwright/test';

const real = process.env.STUDY_E2E_REAL === '1';
const baseURL = 'http://localhost:5174';

export default defineConfig({
  testDir: './e2e/study',
  outputDir: './test-results/study',
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: {
    command: 'pnpm exec vite --mode study --port 5174 --strictPort',
    url: baseURL,
    env: {
      VITE_APP_MODE: 'study',
      VITE_STUDY_FAKE_API: String(!real),
      ...(real && { VITE_API_PROXY: 'http://localhost:8081' }),
    },
  },
});
