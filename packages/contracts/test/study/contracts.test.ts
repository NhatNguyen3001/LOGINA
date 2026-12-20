import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { studyExamples } from '../../src/examples/index.js';
import {
  AboutView,
  ChallengeRes,
  CodeRes,
  CompletionRes,
  CreateSessionRes,
  DebriefRes,
  EvaluationRes,
  FormsRes,
  routeFor,
  type SessionView,
  SessionRes,
  SessionWithAckRes,
  STUDY_API_PREFIX,
  STUDY_ROUTES,
  STUDY_WEB_ROUTES,
  StudyErrorBody,
  StudyInformation,
  TaskRes,
} from '../../src/study/index.js';
import * as studyPublic from '../../src/study/index.js';
import * as studyServer from '../../src/study/server.js';
import { EvaluationResponse, ExportManifest, StudyBundle } from '../../src/study/server.js';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// One schema per starter-kit fixture (lead/tools/make-starter-kit.ts).
const SCHEMAS: Record<keyof typeof studyExamples, z.ZodType> = {
  information: StudyInformation,
  forms: FormsRes,
  about: AboutView,
  sessionCreated: CreateSessionRes,
  code: CodeRes,
  taskQ1Initial: TaskRes,
  taskQ4Initial: TaskRes,
  taskQ5Initial: TaskRes,
  lockAck: SessionWithAckRes,
  challengePending: TaskRes,
  challenge: ChallengeRes,
  reconsideration: TaskRes,
  evaluation: EvaluationRes,
  paused: SessionRes,
  conflict409: StudyErrorBody,
  expired: SessionRes,
  debrief: DebriefRes,
  formBDeclined: SessionRes,
  complete: CompletionRes,
  blocked: SessionRes,
};

// The same list as PUBLIC_FORBIDDEN in lead/tools/make-starter-kit.ts: quoted keys and values,
// so `acceptedIds` or base64 text never match.
const PUBLIC_FORBIDDEN = [
  /"answerKey"/,
  /"condition"/,
  /"CC"/,
  /"MC"/,
  /"accepted"/,
  /"challengeEligibility"/,
  /"conditionReservation"/,
  /"uid"/i,
];

describe('study contracts', () => {
  it('L-1.1 every study example parses with its schema', () => {
    expect(Object.keys(studyExamples).sort()).toEqual(Object.keys(SCHEMAS).sort());
    for (const [name, example] of Object.entries(studyExamples)) {
      const result = SCHEMAS[name as keyof typeof studyExamples].safeParse(example);
      expect(result.success, `${name}: ${result.error?.message}`).toBe(true);
    }
  });

  it('L-1.2 no public example contains a forbidden key', () => {
    for (const [name, example] of Object.entries(studyExamples)) {
      const json = JSON.stringify(example);
      for (const re of PUBLIC_FORBIDDEN) expect(re.test(json), `${name} contains ${re}`).toBe(false);
    }
  });

  describe('L-1.3 routeFor follows the APP-FLOW section 4 precedence table', () => {
    const base: SessionView = studyExamples.paused.session;
    const s = (over: Partial<SessionView>): SessionView => ({ ...base, ...over });

    it.each([
      ['1 no session', null, '/study'],
      ['2 blocked wins over paused and stage', s({ access: 'BLOCKED', status: 'PAUSED', stage: 'TASK' }), '/study/complete'],
      ['2 blocked while ended in debrief', s({ access: 'BLOCKED', status: 'ENDED', stage: 'DEBRIEF' }), '/study/complete'],
      ['3 paused wins over stage', s({ access: 'OPEN', status: 'PAUSED', stage: 'EVALUATION' }), '/study/paused'],
      ['4 instructions', s({ access: 'OPEN', status: 'CREATED', stage: 'INSTRUCTIONS' }), '/study/instructions'],
      ['5 task', s({ access: 'OPEN', status: 'ACTIVE', stage: 'TASK' }), '/study/task'],
      ['6 evaluation', s({ access: 'OPEN', status: 'ACTIVE', stage: 'EVALUATION' }), '/study/evaluation'],
      ['7 debrief', s({ access: 'OPEN', status: 'ENDED', stage: 'DEBRIEF' }), '/study/debrief'],
      ['8 final consent', s({ access: 'OPEN', status: 'ENDED', stage: 'FINAL_CONSENT' }), '/study/final-consent'],
      ['9 complete', s({ access: 'OPEN', status: 'ENDED', stage: 'COMPLETE' }), '/study/complete'],
    ] as const)('row %s', (_row, session, route) => {
      expect(routeFor(session)).toBe(route);
    });

    it('every legal status and stage combination of APP-FLOW section 2 gives a web route', () => {
      const legal: [SessionView['status'], SessionView['stage']][] = [
        ['CREATED', 'INSTRUCTIONS'],
        ['ACTIVE', 'TASK'],
        ['ACTIVE', 'EVALUATION'],
        ['PAUSED', 'TASK'],
        ['PAUSED', 'EVALUATION'],
        ['ENDED', 'DEBRIEF'],
        ['ENDED', 'FINAL_CONSENT'],
        ['ENDED', 'COMPLETE'],
      ];
      const neverReturned = ['/study/consent', '/study/about', '/privacy'];
      for (const access of ['OPEN', 'BLOCKED'] as const) {
        for (const [status, stage] of legal) {
          const route = routeFor(s({ access, status, stage }));
          expect(STUDY_WEB_ROUTES).toContain(route);
          expect(neverReturned).not.toContain(route);
        }
      }
    });
  });

  it('L-1.4 STUDY_ROUTES paths equal vocab.json apiPaths', () => {
    const vocab = JSON.parse(readFileSync(here('./vocab.json'), 'utf8')) as { apiPaths: string[] };
    const routes = Object.values(STUDY_ROUTES);
    const paths = new Set(routes.map((r) => STUDY_API_PREFIX + r.path));
    expect(routes).toHaveLength(25);
    expect(paths.size).toBe(23);
    expect(paths).toEqual(new Set(vocab.apiPaths));
  });

  it('L-1.5 StudyBundle parses tools/study/fixtures/study.synthetic.json', () => {
    const bundle: unknown = JSON.parse(readFileSync(here('../../../../tools/study/fixtures/study.synthetic.json'), 'utf8'));
    const result = StudyBundle.safeParse(bundle);
    expect(result.success, result.error?.message).toBe(true);
  });
});

describe('study contracts 0.4.0', () => {
  it('L-1.9 getFinalForm shares the path of finalConsent and needs a participant', () => {
    expect(STUDY_ROUTES.getFinalForm).toMatchObject({ method: 'GET', path: STUDY_ROUTES.finalConsent.path, auth: 'PARTICIPANT' });
  });
});

describe('study contracts 0.3.0', () => {
  const manifest = {
    exportId: 'sex_01JFSYNTHET1C0000000000001',
    request: {
      studyId: 'study-synthetic',
      studyVersion: 'synthetic-2026-12-v1',
      cutoff: '2026-12-14T00:00:00.000Z',
      recipientClass: 'CUSTODIAN',
      recipients: ['custodian'],
      files: ['manifest.json', 'session_summary.csv'],
      synthetic: true,
    },
    readTime: '2026-12-14T00:00:00.000Z',
    maxWithdrawalSeq: 0,
    schemaVersion: 'v1',
    metricVersion: 'v1',
    contentVersions: { config: 'synthetic-2026-12-v1' },
    counts: { 'manifest.json': 1, 'session_summary.csv': 3 },
    sha256: { 'manifest.json': 'a'.repeat(64), 'session_summary.csv': 'b'.repeat(64) },
    excluded: { notEnded: 0, formBNotAccepted: 0, withdrawn: 0, synthetic: 0, windowOpen: 0 },
    generatedAt: '2026-12-14T00:00:01.000Z',
    publishedAt: null,
  };

  it('L-1.6 ExportManifest accepts counts and hashes for only the requested files', () => {
    const result = ExportManifest.safeParse(manifest);
    expect(result.success, result.error?.message).toBe(true);
    expect(ExportManifest.safeParse({ ...manifest, counts: { 'not-a-file.csv': 1 } }).success).toBe(false);
  });

  it('L-1.7 Condition is only in the server entry', () => {
    expect('Condition' in studyPublic).toBe(false);
    expect('Condition' in studyServer).toBe(true);
  });

  it('L-1.8 EvaluationResponse follows the same decision rule as SubmitEvaluationReq', () => {
    const base = {
      attemptId: studyExamples.evaluation.evaluation.attemptId,
      actionTime: {
        clockSegmentId: '00000000-0000-4000-8000-000000000901',
        elapsedMs: 16000,
        clientTimestamp: '2026-12-14T08:00:16.000Z',
        sequenceEpochId: '00000000-0000-4000-8000-000000000900',
        lastAllocatedSequence: 7,
      },
      decidedAt: '2026-12-14T00:00:00.000Z',
    };
    const ok = (r: object) => EvaluationResponse.safeParse({ ...base, ...r });
    expect(ok({ decision: 'SUBMITTED', intent: 'HELP_RECONSIDER', explanation: null }).success).toBe(true);
    expect(ok({ decision: 'SKIPPED', intent: null, explanation: null }).success).toBe(true);
    expect(ok({ decision: 'SUBMITTED', intent: null, explanation: null }).success).toBe(false);
    expect(ok({ decision: 'SKIPPED', intent: 'HELP_RECONSIDER', explanation: null }).success).toBe(false);
    expect(ok({ decision: 'SKIPPED', intent: null, explanation: 'why' }).success).toBe(false);
  });
});
