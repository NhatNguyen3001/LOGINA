<div align="center">
  <img src="apps/web/public/favicon.svg" width="150" alt="LOGINA logo" />

  <h1>LOGINA</h1>

  <p><i>Teacher-governed reasoning tasks, built from a teacher's own material.</i></p>

  <p>
    <a href="https://logina-dev.web.app"><img src="https://img.shields.io/badge/live%20demo-Firebase%20Hosting-12B5C6" alt="Live demo"></a>
    <img src="https://img.shields.io/badge/built%20for-MIT%20hackathon-A31F34" alt="Built for an MIT hackathon">
    <img src="https://img.shields.io/badge/TypeScript-6-3178C6" alt="TypeScript 6">
    <img src="https://img.shields.io/badge/React-19-61DAFB" alt="React 19">
    <img src="https://img.shields.io/badge/Hono-4-E36002" alt="Hono 4">
    <img src="https://img.shields.io/badge/Gemini-Vertex%20AI-0E3A7E" alt="Gemini on Vertex AI">
    <img src="https://img.shields.io/badge/Google%20Cloud-Run%20%7C%20Firestore%20%7C%20Cloud%20Tasks-4285F4" alt="Google Cloud">
    <img src="https://img.shields.io/badge/languages-English%20%7C%20Vietnamese-2E7D32" alt="English and Vietnamese">
    <img src="https://img.shields.io/badge/tests-767%20passing-brightgreen" alt="767 tests passing">
  </p>

  <p><b>Live Demo:</b> <a href="https://logina-dev.web.app">https://logina-dev.web.app</a></p>

  <p>No sign-in needed: every browser gets its own private workspace.</p>
</div>

---

LOGINA turns a lesson source into a set of five reasoning tasks. AI reads the material and drafts the tasks, the teacher approves the source and the tasks, and students work through each task with one approved prompt to think again. AI never talks to students, and nothing it produces reaches them without a teacher's approval.

## Contents

- [How it works](#how-it-works)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Commands](#commands)
- [Testing](#testing)
- [Deployment](#deployment)
- [Security and privacy](#security-and-privacy)
- [Research data](#research-data)
- [Acknowledgements](#acknowledgements)
- [License](#license)

## How it works

### For teachers

1. **Upload** a PDF or DOCX, up to 20 MB and 10 pages, or use the sample material.
2. **Check the material.** AI reads the material, and the teacher decides every point it flags, then approves the material.
3. **Review the tasks.** AI drafts tasks Q1 to Q5, each with its student prompts, and every evidence quote is checked word for word against the approved source. AI also translates each task into the other language, English or Vietnamese, and a separate check compares the two versions. The teacher reviews both languages side by side. The teacher approves each task before any student can get it.
4. **Assign** the set to a class. Assigning distributes the tasks; it approves nothing.
5. **Track** how students answered. Each answer has one of four outcomes: was right and stayed right, was wrong then got it right, was right then got it wrong, or was wrong and stayed wrong. Class results show the four outcomes, the common mistakes and the students who need follow-up, with a trace for each student. Students see their own outcomes on their results page.

### For students

Each of the five tasks follows the same steps:

1. **Answer on your own.**
2. **Lock in** the answer and record a confidence level.
3. **Think again and final answer:** see one teacher-approved prompt above the full task, with the first answer still selected. The prompt does not say whether the answer is right. Change the answer or leave it, record confidence again, and submit. A changed answer counts as Revise, and an unchanged one as Keep.

| Task | Name | What the student does |
|---|---|---|
| Q1 | Statement | Chooses a statement and the evidence card that supports it |
| Q2 | Rank cards | Drags the cards into order, strongest first |
| Q3 | Trade-off | Chooses a path, what it gives up, and why that cost comes with it |
| Q4 | Counterargument | Places cards from a shared set into one argument, with more cards than blanks |
| Q5 | Sentences | Finishes three sentences from the source in a word or short phrase, or marks one as unsure or lacking evidence |

Each task can also show a "From the lesson" box with something to work with from the approved source: a chart for Q1, lesson lines on the Q2 cards, gain and cost tiles for Q3, in-lesson tiles for Q4 and fact cards for Q5. It shows while answering, on the results page and in the teacher's task review, and it needs no AI at student time.

Students can switch language at any time. All task content changes with it, and their answers stay the same. A translation only reaches students after a teacher approves it.

LOGINA gives no marks and does not rank students, and it makes no claims about learning gains from click data.

## Screenshots

Every screen has a light and a dark theme. GitHub shows the one that matches your own theme, and the links below open either version.

| Choose a side, with no sign-in | Review what AI flagged in the material |
|---|---|
| <picture> <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/entry-dark.png" /> <img src="docs/screenshots/entry-light.png" alt="Entry page with cards to try LOGINA as a teacher or a student" /> </picture> | <picture> <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/teacher-check-dark.png" /> <img src="docs/screenshots/teacher-check-light.png" alt="Check material screen showing the material beside the points to decide" /> </picture> |

| Answer on your own | Think again with one approved prompt |
|---|---|
| <picture> <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/student-answer-dark.png" /> <img src="docs/screenshots/student-answer-light.png" alt="Q1 with a chosen statement and evidence card" /> </picture> | <picture> <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/student-think-again-dark.png" /> <img src="docs/screenshots/student-think-again-light.png" alt="Think again screen showing a prompt above the locked answer, with a Submit button" /> </picture> |

**Track how the class responded**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/teacher-tracking-dark.png" />
  <img src="docs/screenshots/teacher-tracking-light.png" alt="Tracking dashboard with keep or revise counts and confidence from first to final answer for each task" />
</picture>

Light: [entry](docs/screenshots/entry-light.png), [check material](docs/screenshots/teacher-check-light.png), [answer](docs/screenshots/student-answer-light.png), [think again](docs/screenshots/student-think-again-light.png), [tracking](docs/screenshots/teacher-tracking-light.png). Dark: [entry](docs/screenshots/entry-dark.png), [check material](docs/screenshots/teacher-check-dark.png), [answer](docs/screenshots/student-answer-dark.png), [think again](docs/screenshots/student-think-again-dark.png), [tracking](docs/screenshots/teacher-tracking-dark.png).

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture/logina-architecture-dark.png" />
  <img src="docs/architecture/logina-architecture-light.png" alt="LOGINA architecture: the web app reaches the API through Firebase Hosting; the API uses Firestore and queues jobs on Cloud Tasks; a private worker reads uploads from Cloud Storage, calls Vertex AI and appends rows to Google Sheets." />
</picture>

Open [`docs/architecture/logina-architecture.html`](docs/architecture/logina-architecture.html) in a browser for the interactive version. The diagram source is [`logina.architecture.json`](docs/architecture/logina.architecture.json), rendered with [Archify](https://github.com/tt-a1i/archify).

- **Request path.** The React app is served by Firebase Hosting, which also forwards `/api/**` to the API on Cloud Run. Clients reach data only through the API.
- **Sessions.** Each browser signs in anonymously and becomes its own tenant, so workspaces never mix. The request path decides whether a session acts as a teacher or a student.
- **Background jobs.** Parsing, analysis, generation and reruns run in the worker. The API creates one Cloud Task per job, and Cloud Tasks calls the private worker with an OIDC token.
- **AI paths.** The sample material takes a seeded path with no AI calls. Any other upload is read by Gemini on Vertex AI, using the worker's service account rather than an API key.
- **Translation.** Each uploaded task is translated and checked inside the same job, then stored as pairs of original and translated text. Approval copies the pairs into the release, and the API swaps the wording when a student reads the task. AI never runs at student time.
- **Research export.** Consented rows are written to Firestore in the same transaction as the submission, then sent to Google Sheets on a separate throttled queue.

## Tech stack

| Area | Technology |
|---|---|
| Web | React 19, Vite, TanStack Router and Query, Tailwind CSS v4, shadcn/ui (Radix), Tremor charts (Recharts), Sonner, i18next (English and Vietnamese), dnd-kit |
| API and worker | Node.js 22, TypeScript, Hono, Zod |
| Data | Cloud Firestore, Cloud Storage |
| Jobs | Cloud Tasks |
| AI | Gemini on Vertex AI |
| Hosting | Firebase Hosting, Cloud Run, Firebase Auth |
| Tooling | pnpm workspaces, tsup, ESLint, Vitest, Playwright |

## Repository layout

```text
apps/
  api/          Public HTTP API (routes, middleware, services)
  web/          React single-page app, translations and legal pages
  worker/       Background jobs, Gemini prompts and Sheets export
packages/
  contracts/    Zod schemas for requests and responses, shared by every app
  db/           Firestore helpers, repositories and snapshot copying
  domain/       Pure rules: approval gates, quote checks and sample fixtures
  test-utils/   Helpers for live tests
  ui/           Shared design tokens
tools/          Local stack, seeding, research flush, smoke test and deploy script
docs/           Architecture diagram and its source
infra/          Cloud Storage CORS settings
```

## Getting started

### Prerequisites

- Node.js 22.18 or later
- pnpm 9 (`corepack enable`)
- [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) and access to a Firebase project

There are no emulators. The local stack and the tests use a real Firebase project, through a separate `logina-test` Firestore database and a `logina-dev-test` bucket.

### Setup

```bash
pnpm install
pnpm build
gcloud auth application-default login
```

Create `apps/web/.env.development` from `apps/web/.env.example`. Fill in your Firebase web settings, then set these flags:

```bash
VITE_DEMO_MODE=true
VITE_NO_SIGN_IN=true
```

### Run locally

Start the API and worker together, then the web app, in two terminals:

```bash
pnpm dev:stack                  # API and worker on http://localhost:8090
pnpm --filter @logina/web dev   # Web app on http://localhost:5173
```

Open <http://localhost:5173>. Locally, the seeded sample lesson works end to end, Gemini is never called, research export is off, and file uploads are unavailable because signing upload URLs needs the deployed service account.

After changing API or domain code, run `pnpm build` and restart `pnpm dev:stack`.

### Environment files

| File | Purpose |
|---|---|
| `.env.example` | Optional overrides for live tests |
| `apps/web/.env.example` | Firebase web settings and feature flags |
| `.env.deploy.example` | Deployment settings, including the research Sheet ID |

Real `.env` files are git-ignored and must never be committed.

## Commands

| Command | Description |
|---|---|
| `pnpm check` | Build, lint, typecheck and run all unit and integration tests |
| `pnpm test` | Run the unit and integration tests |
| `pnpm e2e` | Run the Playwright browser tests |
| `pnpm dev:stack` | Run the API and worker locally |
| `pnpm seed:start` | Seed the starting state |
| `pnpm seed:snapshots` | Build the workspace snapshots |
| `pnpm make:material` | Generate the sample material PDFs |
| `pnpm research:flush` | Send any unexported research rows to the Sheet |
| `pnpm smoke --base <url>` | Check a deployed site as two fresh browsers (needs `FIREBASE_WEB_API_KEY`) |
| `pnpm deploy:dev` | Run the checks and deploy everything |

## Testing

`pnpm check` is the quality gate, and there is no separate CI pipeline, so run it before opening a pull request.

Tests run against real services, so they need Application Default Credentials. Each test uses a unique tenant and removes what it wrote. Gemini is always stubbed, so tests never call Vertex AI.

```bash
pnpm vitest run apps/api/test/student.test.ts   # One test file
pnpm e2e                                        # Starts the local stack if needed
```

## Deployment

`tools/deploy-dev.sh` deploys the whole system from a clean working tree. It requires `gcloud` and `firebase` logins, and it stops if `pnpm check` fails.

```bash
cp .env.deploy.example .env.deploy
pnpm deploy:dev
```

The script builds both container images with Cloud Build, deploys the worker and then the API to Cloud Run, deploys Firebase Hosting with the Firestore and Storage rules, and finishes with the smoke test. All regional resources are in `asia-southeast1`.

The script now defaults `RESEARCH_ENABLED` to `false`, so the hackathon deploy writes no research rows unless the deployer sets it. The server treats any value other than the exact word `false` as on, so use `true` or `false` only.

## Security and privacy

- **No direct data access.** Firestore and Storage rules deny all client reads and writes. Uploads use signed URLs from the API that expire after 10 minutes.
- **Protected answers.** Answer keys, option quality labels and AI settings never reach a student's browser.
- **Tenant isolation.** Every session gets its own workspace, and API routes are scoped to it.
- **Safe writes.** Every mutation needs an `Idempotency-Key`, so a double click locks an answer only once. Approvals check the draft version and reject stale tabs with a 409.
- **Abuse limits.** The API rate-limits sessions and network addresses, and caps live uploads per day.
- **Strict contracts.** Requests and responses are validated with strict Zod schemas, and errors never include stack traces.
- **No keys in the app.** Google services are called with service account identities.

To report a security issue, email logina.edu@gmail.com rather than opening a public issue.

## Research data

LOGINA supports a research study, and taking part is optional. The tasks work the same whether a participant agrees or declines. Only agreeing participants produce research rows, which use a participant code rather than a name or email address. The full terms are in the [privacy policy](apps/web/src/legal/privacy-policy.md).

The legal pages are drafts awaiting legal review, and the sample figures should be checked against their original sources before any real classroom use.

## Acknowledgements

LOGINA is built on these projects and services:

- **Web:** [React](https://react.dev), [Vite](https://vite.dev), [TanStack Router and Query](https://tanstack.com), [Tailwind CSS](https://tailwindcss.com), [shadcn/ui](https://ui.shadcn.com), [Radix](https://www.radix-ui.com), [Tremor](https://tremor.so) (Apache 2.0), [Recharts](https://recharts.org), [Sonner](https://sonner.emilkowal.ski), [i18next](https://www.i18next.com), [dnd-kit](https://dndkit.com), [Lucide](https://lucide.dev) and [Be Vietnam Pro](https://fonts.google.com/specimen/Be+Vietnam+Pro)
- **Backend:** [Node.js](https://nodejs.org), [TypeScript](https://www.typescriptlang.org), [Hono](https://hono.dev), [Zod](https://zod.dev), [pdf-lib](https://pdf-lib.js.org) and [Mammoth](https://github.com/mwilliamson/mammoth.js)
- **Cloud:** [Firebase](https://firebase.google.com) and [Google Cloud](https://cloud.google.com) (Cloud Run, Firestore, Cloud Storage and Cloud Tasks)
- **AI:** [Gemini](https://ai.google.dev) on [Vertex AI](https://cloud.google.com/vertex-ai)
- **Tooling:** [pnpm](https://pnpm.io), [tsup](https://github.com/egoist/tsup), [ESLint](https://eslint.org), [Vitest](https://vitest.dev) and [Playwright](https://playwright.dev)
- **Development:** [Claude Code](https://claude.com/claude-code) and [Archify](https://github.com/tt-a1i/archify)

## License

This is a private project, and no open-source license has been granted. All rights are reserved by the LOGINA team.
