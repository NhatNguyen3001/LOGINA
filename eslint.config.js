import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import i18next from 'eslint-plugin-i18next';
import tseslint from 'typescript-eslint';

// The web app never imports server-side or analytics code. Study: the server-only contracts entry is banned
// everywhere in apps/web; the examples only outside the fake API and tests.
const WEB_BANNED_PATHS = [
  'firebase/firestore',
  'firebase/storage',
  'firebase-admin',
  'firebase/analytics',
  '@vercel/analytics',
  'posthog-js',
  '@logina/contracts/study/internal',
];
const WEB_BANNED_PATTERNS = [
  'firebase/firestore/*',
  'firebase/storage/*',
  'firebase-admin/*',
  '@google-cloud/*',
  'react-ga*',
  '@sentry/*',
  '**/packages/domain/fixtures/*',
  '@logina/domain',
];
const WEB_EXAMPLES_PATTERNS = ['@logina/contracts/examples', '@logina/contracts/examples/*'];

export default defineConfig([
  globalIgnores(['**/test-results/', '**/playwright-report/', '**/dist/', '**/node_modules/', '**/coverage/', '.claude/', '.codegraph/', '.superpowers/']),
  js.configs.recommended,
  tseslint.configs.recommended,
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }] } },
  {
    files: ['apps/web/**'],
    rules: { 'no-restricted-imports': ['error', { paths: WEB_BANNED_PATHS, patterns: [...WEB_BANNED_PATTERNS, ...WEB_EXAMPLES_PATTERNS] }] },
  },
  {
    // The fake study API, unit tests and e2e may use the examples. A later block replaces the rule's options
    // instead of merging them, so it repeats the shared lists.
    files: ['apps/web/src/features/study/api/fake/**', 'apps/web/test/**', 'apps/web/e2e/**'],
    rules: { 'no-restricted-imports': ['error', { paths: WEB_BANNED_PATHS, patterns: WEB_BANNED_PATTERNS }] },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    plugins: { i18next },
    rules: {
      'i18next/no-literal-string': ['error', { mode: 'jsx-text-only' }],
      'no-restricted-syntax': [
        'error',
        { selector: 'Literal[value=/(^|\\s)[a-z:-]+-\\[/]', message: 'Use design tokens, not arbitrary Tailwind values.' },
        { selector: 'TemplateElement[value.raw=/(^|\\s)[a-z:-]+-\\[/]', message: 'Use design tokens, not arbitrary Tailwind values.' },
      ],
    },
  },
]);
