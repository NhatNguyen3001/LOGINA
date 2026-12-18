import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Q1TaskBody, Q2TaskBody, Q3TaskBody, Q4TaskBody, Q5TaskBody, type Artifact } from '@logina/contracts';
import type { ServerBody } from '../src/facts.js';
import { FOLLOW_UP_MIN_WRONG, confidenceFlag, endedWrong, judgeArtifact, outcomeOf } from '../src/outcome.js';
import { tenPointConfidence } from '../src/confidence.js';
import { materialProblems, tableMaterial } from '../src/material.js';
import type { Q1Labels } from '../src/selector.js';
import { FIXTURE_NAMES, FIXTURE_SCHEMAS, loadFixture, fixtureDir, type DraftFixture } from '../src/fixtures.js';

const LOCALES = ['en', 'vi'] as const;

/** Every string that is an ID or code stays; prose is blanked, so en and vi can be compared by structure. */
const structure = (value: unknown, key = ''): unknown => {
  if (Array.isArray(value)) return value.map((item) => structure(item, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, structure(v, k)]));
  }
  if (key === 'end') return 0;
  const isProse = /^(locator|sourceRef|sourceRefs|sourceAnchor)$/.test(key);
  const isId = !isProse && /(Id|Ids|Refs|id|Fixture|field|op|slot|status|mode|choice|version)$/.test(key);
  return typeof value === 'string' && !isId ? '' : value;
};

const materialLocators = (locale: 'en' | 'vi'): Set<string> => {
  const path = fileURLToPath(new URL(`${fixtureDir(locale)}/material.md`, import.meta.url));
  const markers = readFileSync(path, 'utf8').matchAll(/\{\{(?:para (p\d+-\d+)|(table [\d.]+)|(secondary))\}\}/g);
  return new Set([...markers].map((m) => m[1] ?? m[2] ?? m[3]!));
};

describe.each(LOCALES)('fixtures in %s', (locale) => {
  it.each(FIXTURE_NAMES)('every fixture parses with its schema: %s', (name) => {
    expect(() => FIXTURE_SCHEMAS[name].parse(loadFixture(name, locale))).not.toThrow();
  });

  it('M08 no Generated E text appears in source.json', () => {
    const source = JSON.stringify(loadFixture('source', locale));
    const q1 = loadFixture('q1-v3', locale) as DraftFixture;
    for (const card of q1.generatedE!) expect(source).not.toContain(card.text);
  });

  it('no fixture text contains an em-dash', () => {
    for (const name of FIXTURE_NAMES) expect(JSON.stringify(loadFixture(name, locale))).not.toContain(String.fromCharCode(0x2014));
  });

  it('material.md paragraph locators match source.json', () => {
    const known = materialLocators(locale);
    const source = loadFixture('source', locale) as { units: { id: string }[] };
    expect(source.units.length).toBeGreaterThan(0);
    for (const unit of source.units) expect(known).toContain(unit.id);
  });

  it('scripted-edits has q4-tn2-fix and its message drops the leaking phrase', () => {
    const edits = loadFixture('scripted-edits', locale) as { id: string; payload: { message?: string } }[];
    const fix = edits.find((edit) => edit.id === 'q4-tn2-fix');
    expect(fix?.payload.message).toBeTruthy();
    expect(fix?.payload.message).not.toMatch(/labor productivity rose|năng suất lao động tăng/);
    const leaking = (loadFixture('q4-v3', locale) as DraftFixture).challengeCandidates.find((c) => c.challengeId === 'TN2');
    expect(leaking?.message).toMatch(/labor productivity rose|năng suất lao động tăng/);
  });

  it('draft versions at approval are Q1 v4, Q2 v2, Q3 v2, Q4 v4, Q5 v3', () => {
    const versions = (['q1-v4', 'q2', 'q3', 'q4-v4', 'q5'] as const).map(
      (name) => (loadFixture(name, locale) as DraftFixture).draftVersion,
    );
    expect(versions).toEqual([4, 2, 2, 4, 3]);
  });

  it('Q1 has 16 pairs, 4 statements, 4 cards, 4 prompts and one fallback', () => {
    for (const name of ['q1-v3', 'q1-v4'] as const) {
      const draft = loadFixture(name, locale) as DraftFixture;
      expect(draft.pairAlignments).toHaveLength(16);
      expect(draft.answerOptions).toHaveLength(4);
      expect(draft.generatedE).toHaveLength(4);
      expect(draft.challengeCandidates).toHaveLength(5);
      expect(draft.challengeCandidates.filter((c) => c.isNeutralFallback)).toHaveLength(1);
    }
  });
});

describe('en and vi', () => {
  it.each(FIXTURE_NAMES)('en and vi fixtures have identical IDs and structure: %s', (name) => {
    expect(structure(loadFixture(name, 'vi'))).toEqual(structure(loadFixture(name, 'en')));
  });
});

describe.each(LOCALES)('lesson material in %s', (locale) => {
  const HIDDEN = ['acceptedOrders', 'supportedReasons', 'slotFits', 'keywordPartitions'];
  const SLOTS = {
    'q1-v3': ['Q1', Q1TaskBody],
    'q1-v4': ['Q1', Q1TaskBody],
    q2: ['Q2', Q2TaskBody],
    q3: ['Q3', Q3TaskBody],
    'q4-v3': ['Q4', Q4TaskBody],
    'q4-v4': ['Q4', Q4TaskBody],
    q5: ['Q5', Q5TaskBody],
  } as const;
  const source = loadFixture('source', locale) as {
    units: { id: string; text: string; figure?: { dataTable: string[][] } }[];
  };
  const unitTexts = source.units.map((u) => u.text);
  const body = (name: keyof typeof SLOTS): Record<string, unknown> =>
    (loadFixture(name, locale) as DraftFixture).taskBody as Record<string, unknown>;
  const publicBody = (name: keyof typeof SLOTS): Record<string, unknown> =>
    Object.fromEntries(Object.entries(body(name)).filter(([key]) => !HIDDEN.includes(key)));

  it.each(Object.keys(SLOTS) as (keyof typeof SLOTS)[])('%s: the public part of the body parses and has no material problems', (name) => {
    const [slot, schema] = SLOTS[name];
    expect(() => schema.parse(publicBody(name))).not.toThrow();
    expect(materialProblems(slot, body(name), unitTexts)).toEqual([]);
  });

  it('Q1 carries exactly the table lifted from the Table 8.1 unit, in both versions', () => {
    const unit = source.units.find((u) => u.id === 'table 8.1')!;
    for (const name of ['q1-v3', 'q1-v4'] as const) {
      const table = (body(name) as { material?: { table: { caption: string; sourceRef: string } } }).material?.table;
      expect(table).toBeDefined();
      expect(table).toEqual(tableMaterial(unit.figure!.dataTable, table!.caption, table!.sourceRef, locale));
      expect(table!.sourceRef).toBe(locale === 'en' ? 'Table 8.1' : 'B\u1ea3ng 8.1');
    }
  });

  it('every Q2 card has a source line, key phrase and question; Q3 options have gains; Q4 has checks; Q5 has facts', () => {
    const cards = (body('q2') as { cards: Record<string, unknown>[] }).cards;
    for (const card of cards) {
      expect(typeof card.sourceLine).toBe('string');
      expect(typeof card.keyPhrase).toBe('string');
      expect(typeof card.ask).toBe('string');
    }
    for (const option of (body('q3') as { options: Record<string, unknown>[] }).options) {
      expect(Array.isArray(option.gains)).toBe(true);
    }
    const checks = (body('q4-v4') as { checks: { inLesson: boolean }[] }).checks;
    expect(checks).toHaveLength(6);
    expect(checks.filter((c) => c.inLesson)).toHaveLength(3);
    expect((body('q5') as { facts: unknown[] }).facts).toHaveLength(6);
  });

  it('the v3 and v4 versions of Q1 and Q4 carry the same material', () => {
    expect(body('q1-v3')).toEqual(body('q1-v4'));
    expect((body('q4-v3') as { checks: unknown }).checks).toEqual((body('q4-v4') as { checks: unknown }).checks);
  });
});

interface Material {
  material?: { table: { rows: unknown[]; columns: unknown[] } };
  cards?: { cardId: string; sourceLine?: unknown; keyPhrase?: unknown; ask?: unknown }[];
  options?: { optionId: string; gains?: unknown[] }[];
  checks?: { checkId: string; inLesson: boolean }[];
  facts?: { factId: string }[];
}

describe('lesson material, en and vi', () => {
  it.each(['q1-v4', 'q2', 'q3', 'q4-v4', 'q5'] as const)('%s: same ids and counts in en and vi', (name) => {
    const ids = (locale: 'en' | 'vi'): unknown => {
      const b = (loadFixture(name, locale) as DraftFixture).taskBody as Material;
      return {
        rows: b.material?.table.rows.length,
        columns: b.material?.table.columns.length,
        cards: b.cards?.map((c) => [c.cardId, c.sourceLine !== undefined, c.keyPhrase !== undefined, c.ask !== undefined]),
        gains: b.options?.map((o) => [o.optionId, o.gains?.length]),
        checks: b.checks?.map((c) => [c.checkId, c.inLesson]),
        facts: b.facts?.map((f) => f.factId),
      };
    };
    expect(ids('vi')).toEqual(ids('en'));
  });
});

interface ScriptTask {
  slot: 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'Q5';
  initial: Record<string, unknown>;
  initialConfidence: number;
  choice: 'KEEP' | 'REVISE';
  final: Record<string, unknown>;
  finalConfidence: number;
}
interface ScriptStudent {
  participantNumber: number;
  tasks: ScriptTask[];
}

describe('sample class of 30', () => {
  const q1Draft = loadFixture('q1-v4', 'en') as DraftFixture;
  const labels: Q1Labels = {
    answers: Object.fromEntries(q1Draft.answerOptions!.map((a) => [a.answerOptionId, (a as unknown as { answerCorrectness: string }).answerCorrectness])),
    evidence: Object.fromEntries(q1Draft.generatedE!.map((e) => [e.generatedEId, (e as unknown as { qualityRelativeToCorrectA: string }).qualityRelativeToCorrectA])),
    pairs: Object.fromEntries(q1Draft.pairAlignments!.map((p) => [`${p.answerOptionId}__${p.generatedEId}`, p.pairAlignment])),
  };
  const bodies = (locale: 'en' | 'vi'): Record<string, ServerBody> => ({
    Q2: (loadFixture('q2', locale) as DraftFixture).taskBody as ServerBody,
    Q3: (loadFixture('q3', locale) as DraftFixture).taskBody as ServerBody,
    Q4: (loadFixture('q4-v4', locale) as DraftFixture).taskBody as ServerBody,
    Q5: (loadFixture('q5', locale) as DraftFixture).taskBody as ServerBody,
  });
  const script = (locale: 'en' | 'vi') => loadFixture('simulate-class', locale) as unknown as ScriptStudent[];

  const judged = (locale: 'en' | 'vi') => {
    const body = bodies(locale);
    return script(locale).map((student) => ({
      student,
      rows: student.tasks.map((task) => {
        const initial = judgeArtifact({ slot: task.slot, ...task.initial } as Artifact, labels, body[task.slot]);
        const final = judgeArtifact({ slot: task.slot, ...task.final } as Artifact, labels, body[task.slot]);
        return { task, initial, final, outcome: outcomeOf(initial, final) };
      }),
    }));
  };

  it('has 30 students numbered 1 to 30, each with Q1 to Q5 in order', () => {
    const students = script('en');
    expect(students.map((s) => s.participantNumber)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    for (const s of students) expect(s.tasks.map((t) => t.slot)).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'Q5']);
  });

  it.each(LOCALES)('%s: all four outcomes appear on at least three of the five tasks', (locale) => {
    const rows = judged(locale).flatMap((j) => j.rows);
    const full = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'].filter((slot) => new Set(rows.filter((r) => r.task.slot === slot).map((r) => r.outcome)).size === 4);
    expect(full.length).toBeGreaterThanOrEqual(3);
  });

  it.each(LOCALES)('%s: 60 to 75 percent of the 150 answers end right', (locale) => {
    const rows = judged(locale).flatMap((j) => j.rows);
    expect(rows).toHaveLength(150);
    const ended = rows.filter((r) => r.final.right).length;
    expect(ended).toBeGreaterThanOrEqual(90);
    expect(ended).toBeLessThanOrEqual(112);
  });

  it.each(LOCALES)('%s: at least 8 students share the Q1 partial-evidence mistake', (locale) => {
    const shared = judged(locale).filter((j) => j.rows[0]!.final.reasonKey === 'q1.partial');
    expect(shared.length).toBeGreaterThanOrEqual(8);
  });

  it.each(LOCALES)('%s: 5 to 8 students end two or more answers wrong', (locale) => {
    const struggling = judged(locale).filter((j) => j.rows.filter((r) => endedWrong(r.outcome)).length >= FOLLOW_UP_MIN_WRONG);
    expect(struggling.length).toBeGreaterThanOrEqual(5);
    expect(struggling.length).toBeLessThanOrEqual(8);
  });

  it.each(LOCALES)('%s: at least 2 students are flagged each way', (locale) => {
    const flags = judged(locale).map((j) => confidenceFlag(j.rows.map((r) => r.outcome), j.student.tasks.map((t) => tenPointConfidence(t.finalConfidence))));
    expect(flags.filter((f) => f === 'CONFIDENT_NEEDS_HELP').length).toBeGreaterThanOrEqual(2);
    expect(flags.filter((f) => f === 'UNSURE_DOING_WELL').length).toBeGreaterThanOrEqual(2);
  });

  it.each(LOCALES)('%s: choice is REVISE exactly when initial and final differ', (locale) => {
    for (const task of script(locale).flatMap((s) => s.tasks)) {
      expect(task.choice).toBe(JSON.stringify(task.initial) === JSON.stringify(task.final) ? 'KEEP' : 'REVISE');
    }
  });

  it('en and vi give the same choices and confidences, differing only in Q5 text', () => {
    const blank = (students: ScriptStudent[]) =>
      students.map((s) => ({
        ...s,
        tasks: s.tasks.map((t) => (t.slot === 'Q5' ? { ...t, initial: blankText(t.initial), final: blankText(t.final) } : t)),
      }));
    const blankText = (artifact: Record<string, unknown>) => ({
      answers: (artifact.answers as { starterId: string; text: string }[]).map((a) => ({ ...a, text: '' })),
    });
    expect(blank(script('vi'))).toEqual(blank(script('en')));
  });

  it('no sample class text contains an em-dash', () => {
    for (const locale of LOCALES) expect(JSON.stringify(script(locale))).not.toContain(String.fromCharCode(0x2014));
  });
});
