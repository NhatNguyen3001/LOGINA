import { defineConfig } from '@playwright/test';

const real = process.env.STUDY_E2E_REAL === '1';
const staging = process.env.STUDY_E2E_BASE_URL;
const baseURL = staging || 'http://localhost:5174';

export default defineConfig({
  testDir: './e2e/study',
  ...(staging || real ? { testMatch: '**/journeys.spec.ts' } : {}),
  outputDir: './test-results/study',
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: staging ? undefined : {
    command: 'pnpm exec vite --mode study --port 5174 --strictPort',
    url: baseURL,
    env: {
      VITE_APP_MODE: 'study',
      VITE_STUDY_FAKE_API: String(!real),
      ...(real && { VITE_API_PROXY: 'http://localhost:8081' }),
    },
  },
});
