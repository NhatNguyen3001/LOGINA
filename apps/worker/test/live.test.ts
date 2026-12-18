import { deterministicChecks, withCleanMaterial, withQ1Table, type UnitDoc } from '../src/jobs/content.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { decodeNested, encodeNested } from '@logina/db';
import { loadFixture, studentTexts, tableMaterial, type DraftFixture } from '@logina/domain';
import { liveSetup, testSchoolId, type LiveProject } from '@logina/test-utils';
import { z } from 'zod';
import { generateStructured, modelFor, type AiWait } from '../src/ai/model.js';
import { generatorSchema } from '../src/ai/schemas.js';
import { translateTask } from '../src/jobs/translate.js';
import { testWorkerConfig } from '../src/config.js';
import { createWorker, type WorkerDeps } from '../src/worker.js';
import * as docx from '../src/live/docx.js';
import { stubGenai, type StubGenai } from './fakes/genai.js';

let live: LiveProject;
const schoolId = testSchoolId();
const lessons: string[] = [];
const jobs: string[] = [];
const paragraph = 'The share of workers in farming fell from 49.5 percent to 29.1 percent over the period in this lesson.';
const reading = (language: string, text = paragraph) => ({
  language,
  pages: [{ n: 1, paragraphs: [{ k: 1, text }, { k: 2, text: `${text} Again.` }], tables: [{ k: 1, dataTable: [['a', 'b'], ['1', '2']] }], figures: [{ k: 1, altText: 'Chart' }] }],
});
const claim = (id: string, quote = '49.5 percent') => ({ id, wording: `Claim ${id}`, evidence: [{ locator: 'p1-1', quote }] });
const analysis = { claims: [claim('c1'), claim('c2'), claim('c3')], issues: [] };

let n = 0;
let cancelledJob = '';
async function setup(fields: object = {}, material: object = {}): Promise<{ lessonId: string; jobId: string }> {
  n += 1;
  const lessonId = `les_${schoolId}_${n}`;
  const jobId = `job_${schoolId}_${n}`;
  lessons.push(lessonId);
  jobs.push(jobId);
  await live.db.doc(`lessons/${lessonId}`).set({
    schoolId, aiMode: 'LIVE', contentLocale: 'en', stage: 'CLARIFY', currentMaterialVersionId: 'mat_1', currentIntentVersionId: 'int_1', currentSourceModelVersionId: 'smv_1', currentTaskDraftIds: {}, activeJobId: jobId, ...fields,
  });
  await live.db.doc(`lessons/${lessonId}/materialVersions/mat_1`).set({ mimeType: 'application/pdf', storagePath: `uploads/${lessonId}/f.pdf`, parseStatus: 'PENDING', ...material });
  await live.db.doc(`jobs/${jobId}`).set({ schoolId, lessonId, type: 'PARSE', status: 'QUEUED', steps: [], targetIds: [] });
  return { lessonId, jobId };
}

const worker = (genai: StubGenai, overrides: Partial<WorkerDeps> = {}) =>
  createWorker({ db: live.db, bucket: live.bucket, genai, config: testWorkerConfig(), loadFixture, ...overrides });
const job = async (id: string) => (await live.db.doc(`jobs/${id}`).get()).data()!;
const docs = async (path: string) => (await live.db.collection(path).get()).docs;
/** The sample lesson's table unit, stored the way the parser stores it (inner arrays wrapped). */
async function seedTableUnit(lessonId: string): Promise<void> {
  const { id, figure, ...sample } = (loadFixture('source', 'en') as unknown as { units: { id: string; figure: { dataTable: string[][] } }[] }).units.find((u) => u.id === 'table 8.1')!;
  await live.db.doc(`lessons/${lessonId}/sourceUnits/${id}`).set({ ...sample, figure: { ...figure, dataTable: encodeNested(figure.dataTable) } });
}
const roleCalls = (genai: StubGenai, role: string) => genai.calls.filter((c) => c.role === role);
const textOf = (call: StubGenai['calls'][number]) => call.parts.map((p) => ('text' in p ? p.text : '')).join('\n');

beforeAll(async () => {
  live = await liveSetup();
});

afterAll(async () => {
  await Promise.all(lessons.map((id) => live.db.recursiveDelete(live.db.doc(`lessons/${id}`))));
  await Promise.all(jobs.map((id) => live.db.doc(`jobs/${id}`).delete()));
});

describe('live PARSE', () => {
  it('LIVE PARSE of a PDF sends the gs URI as fileData to READER_MODEL and writes readBy AI units', async () => {
    const genai = stubGenai({ reader: reading('en'), analyzer: analysis });
    const { lessonId, jobId } = await setup();
    await worker(genai).runJob(jobId);
    const [call] = roleCalls(genai, 'reader');
    expect(call?.model).toBe(testWorkerConfig().readerModel);
    expect(call?.parts).toContainEqual({ fileData: { fileUri: `gs://logina-dev-test/uploads/${lessonId}/f.pdf`, mimeType: 'application/pdf' } });
    const units = await docs(`lessons/${lessonId}/sourceUnits`);
    expect(units.map((u) => u.id).sort()).toEqual(['fig1-1', 'p1-1', 'p1-2', 't1-1']);
    expect(units.every((u) => u.data().readBy === 'AI')).toBe(true);
    expect(await job(jobId)).toMatchObject({ status: 'DONE' });
  });

  it('LIVE lesson never reads fixtures', async () => {
    const genai = stubGenai({ reader: reading('en'), analyzer: analysis });
    const spy = vi.fn(loadFixture);
    const { jobId } = await setup();
    await worker(genai, { loadFixture: spy }).runJob(jobId);
    expect(spy).not.toHaveBeenCalled();
  });

  it('SEEDED lesson never calls Gemini', async () => {
    const genai = stubGenai();
    const { jobId } = await setup({ aiMode: 'SEEDED' });
    await worker(genai).runJob(jobId);
    expect(genai.calls).toHaveLength(0);
  });

  it('SEEDED_AI=true override makes a LIVE lesson fail PARSE with LIVE_DISABLED', async () => {
    const genai = stubGenai();
    const { jobId } = await setup();
    await worker(genai, { config: testWorkerConfig({ seededAi: true }) }).runJob(jobId);
    expect(await job(jobId)).toMatchObject({ status: 'FAILED', error: { code: 'LIVE_DISABLED' } });
    expect(genai.calls).toHaveLength(0);
  });

  it('reader output under 100 characters fails UNREADABLE', async () => {
    const { lessonId, jobId } = await setup();
    await worker(stubGenai({ reader: reading('en', 'x') })).runJob(jobId);
    expect(await job(jobId)).toMatchObject({ status: 'FAILED', error: { code: 'UNREADABLE' } });
    expect((await live.db.doc(`lessons/${lessonId}/materialVersions/mat_1`).get()).data()).toMatchObject({ parseStatus: 'FAILED', refusal: { code: 'UNREADABLE' } });
  });

  it('detected language other fails UNSUPPORTED_LANGUAGE', async () => {
    const { jobId } = await setup();
    await worker(stubGenai({ reader: reading('other') })).runJob(jobId);
    expect(await job(jobId)).toMatchObject({ error: { code: 'UNSUPPORTED_LANGUAGE' } });
  });

  it('DOCX over 6,000 words fails TOO_MANY_PAGES without calling Gemini', async () => {
    const convert = vi.spyOn(docx, 'docxToText').mockResolvedValue({ text: 'x', wordCount: 6001 });
    const genai = stubGenai();
    const { lessonId, jobId } = await setup({}, { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    await live.bucket.file(`uploads/${lessonId}/f.pdf`).save(Buffer.from('x'));
    await worker(genai).runJob(jobId);
    convert.mockRestore();
    expect(await job(jobId)).toMatchObject({ error: { code: 'TOO_MANY_PAGES' } });
    expect(genai.calls).toHaveLength(0);
  });

  it('a DOCX that mammoth cannot open fails UNREADABLE without calling Gemini', async () => {
    const genai = stubGenai();
    const { lessonId, jobId } = await setup({}, { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    await live.bucket.file(`uploads/${lessonId}/f.pdf`).save(Buffer.from('not a zip'));
    await worker(genai).runJob(jobId);
    expect(await job(jobId)).toMatchObject({ error: { code: 'UNREADABLE' } });
    expect(genai.calls).toHaveLength(0);
  });

  it('LIVE PARSE of a DOCX sends text, not the file', async () => {
    const convert = vi.spyOn(docx, 'docxToText').mockResolvedValue({ text: 'Word text', wordCount: 2 });
    const genai = stubGenai({ reader: reading('en'), analyzer: analysis });
    const { lessonId, jobId } = await setup({}, { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    await live.bucket.file(`uploads/${lessonId}/f.pdf`).save(Buffer.from('x'));
    await worker(genai).runJob(jobId);
    convert.mockRestore();
    const [call] = roleCalls(genai, 'reader');
    expect(call?.parts.some((p) => 'fileData' in p)).toBe(false);
    expect(textOf(call!)).toContain('Word text');
  });

  it('language mismatch pauses PARSE with NEEDS_INPUT and keeps activeJobId', async () => {
    const { lessonId, jobId } = await setup();
    await worker(stubGenai({ reader: reading('vi') })).runJob(jobId);
    expect(await job(jobId)).toMatchObject({ status: 'NEEDS_INPUT', question: { kind: 'LANGUAGE_MISMATCH', detected: 'vi', chosen: 'en' } });
    expect((await live.db.doc(`lessons/${lessonId}`).get()).data()?.activeJobId).toBe(jobId);
  });

  it('answer resumes without a second reader call and continues to ANALYZE', async () => {
    const genai = stubGenai({ reader: reading('vi'), analyzer: analysis });
    const { jobId } = await setup();
    await worker(genai).runJob(jobId);
    await live.db.doc(`jobs/${jobId}`).update({ status: 'QUEUED', answer: 'KEEP_CHOSEN' });
    await worker(genai).runJob(jobId);
    expect(roleCalls(genai, 'reader')).toHaveLength(1);
    expect(roleCalls(genai, 'analyzer')).toHaveLength(1);
    expect(await job(jobId)).toMatchObject({ status: 'DONE' });
  });

  it('records readerVersion, detectedLocale and pageCount on the material version', async () => {
    const { lessonId, jobId } = await setup();
    await worker(stubGenai({ reader: reading('en'), analyzer: analysis })).runJob(jobId);
    expect((await live.db.doc(`lessons/${lessonId}/materialVersions/mat_1`).get()).data()).toMatchObject({ readerVersion: testWorkerConfig().readerModel, detectedLocale: 'en', pageCount: 1, parseStatus: 'DONE' });
  });
});

describe('live ANALYZE', () => {
  it('analyzer receives the numbered source units only', async () => {
    const genai = stubGenai({ reader: reading('en'), analyzer: analysis });
    const { jobId } = await setup();
    await worker(genai).runJob(jobId);
    const [call] = roleCalls(genai, 'analyzer');
    expect(call?.parts.some((p) => 'fileData' in p)).toBe(false);
    expect(textOf(call!)).toContain(`[p1-1] ${paragraph}`);
  });

  it('quote not found verbatim in the cited unit is dropped and raised as an issue', async () => {
    const invented = { ...analysis, claims: [...analysis.claims, claim('c4', '50.0 percent')] };
    const { lessonId, jobId } = await setup();
    await worker(stubGenai({ reader: reading('en'), analyzer: invented })).runJob(jobId);
    const issues = (await docs(`lessons/${lessonId}/clarificationIssues`)).map((d) => d.data());
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: 'BLOCKER', issueType: 'MISSING' });
    expect(issues[0]?.bubble).toContain('AI could not locate this in the source');
    expect((await docs(`lessons/${lessonId}/sourceClaims`)).map((d) => d.id).sort()).toEqual(['c1', 'c2', 'c3']);
  });

  it('fewer than 3 claims with verified evidence fails TOO_LITTLE_CONTENT', async () => {
    const { jobId } = await setup();
    await worker(stubGenai({ reader: reading('en'), analyzer: { claims: [claim('c1')], issues: [] } })).runJob(jobId);
    expect(await job(jobId)).toMatchObject({ status: 'FAILED', error: { code: 'TOO_LITTLE_CONTENT' } });
  });

  it('schema failure twice fails AI_FAILED', async () => {
    const genai = stubGenai({ reader: reading('en'), analyzer: { wrong: true } });
    const { jobId } = await setup();
    await worker(genai).runJob(jobId);
    expect(roleCalls(genai, 'analyzer')).toHaveLength(2);
    expect(await job(jobId)).toMatchObject({ error: { code: 'AI_FAILED' } });
  });

  it('with no issues the lesson goes straight to SOURCE_REVIEW', async () => {
    const { lessonId, jobId } = await setup();
    await worker(stubGenai({ reader: reading('en'), analyzer: analysis })).runJob(jobId);
    expect((await live.db.doc(`lessons/${lessonId}`).get()).data()?.stage).toBe('SOURCE_REVIEW');
  });
});

describe('generator output', () => {
  it.each([['Q2', 'q2'], ['Q3', 'q3'], ['Q4', 'q4-v4'], ['Q5', 'q5']] as const)('%s accepts the shape students need', (slot, name) => {
    const parsed = generatorSchema(slot).safeParse({ draft: loadFixture(name, 'en'), ruleBundle: loadFixture(`rule-bundles/${slot.toLowerCase()}` as 'rule-bundles/q2', 'en') });
    expect(parsed.error?.issues ?? []).toEqual([]);
  });

  it('a made-up task body is refused', () => {
    const draft = { ...(loadFixture('q2', 'en') as DraftFixture), taskBody: { targetClaim: 'x', evidenceOptions: [] } };
    expect(generatorSchema('Q2').safeParse({ draft, ruleBundle: loadFixture('rule-bundles/q2', 'en') }).success).toBe(false);
  });

  it('Q1 has no task body', () => {
    const parsed = generatorSchema('Q1').safeParse({ draft: loadFixture('q1-v4', 'en'), ruleBundle: loadFixture('rule-bundles/q1', 'en') });
    expect(parsed.error?.issues ?? []).toEqual([]);
  });
});

describe('lesson material', () => {
  const emptyBundle = (slot: string) => ({ slot, version: 1, fallbackChallengeId: 'FB', candidates: [] }) as never;
  const cleaned = (slot: 'Q2' | 'Q3' | 'Q4' | 'Q5', taskBody: object, texts: string[]) => {
    const { draft, removed } = withCleanMaterial({ slot, challengeCandidates: [{ challengeId: 'FB', isNeutralFallback: true }], taskBody } as unknown as DraftFixture, texts);
    return { body: draft.taskBody, check: deterministicChecks(draft, emptyBundle(slot), [], removed).find((c) => c.checkId === 'LESSON_MATERIAL') };
  };
  const material = (slot: 'Q2' | 'Q3' | 'Q4' | 'Q5', taskBody: object, texts: string[]) => cleaned(slot, taskBody, texts).check;
  const q2 = (sourceLine: string) => ({ cards: [{ cardId: 'a', text: 'x', sourceLine, keyPhrase: 'fell sharply' }] });

  it('a Q2 line that is not in the units is taken out, and the check passes naming what went', () => {
    const texts = ['Farming fell sharply from 2010 to 2021.'];
    expect(material('Q2', q2('Farming fell sharply from 2010 to 2021.'), texts)).toMatchObject({ status: 'PASS', affectedIds: [] });
    const bad = cleaned('Q2', q2('Farming rose slowly.'), texts);
    expect(bad.check).toMatchObject({ status: 'PASS', affectedIds: ['Q2_LINE_NOT_IN_SOURCE'] });
    expect(bad.body).toEqual({ cards: [{ cardId: 'a', text: 'x' }] });
  });

  it('with no unit texts the line is not judged, but other problems still are', () => {
    expect(material('Q2', q2('Anything at all.'), [])?.affectedIds).toEqual(['Q2_PHRASE_NOT_IN_LINE']);
    expect(material('Q5', { facts: [{ factId: 'f', text: 't' }] }, [])).toMatchObject({ status: 'PASS', affectedIds: ['Q5_FACTS_COUNT'] });
  });

  it('a Q1 body keeps only the chart, whatever else the model wrote', () => {
    const q1 = loadFixture('q1-v4', 'en') as DraftFixture;
    const { units } = loadFixture('source', 'en') as unknown as { units: UnitDoc[] };
    const withJunk = { ...q1, taskBody: { ...q1.taskBody, junk: 1 }, dependencyManifest: { ...q1.dependencyManifest, sourceUnitIds: ['table 8.1'] } };
    expect(Object.keys(withQ1Table(withJunk, units, 'en').taskBody!)).toEqual(['material']);
    const noTable = { ...withJunk, dependencyManifest: { ...q1.dependencyManifest, sourceUnitIds: [] } };
    expect(withQ1Table(noTable, units, 'en').taskBody).toBeUndefined();
  });

  it('a Vietnamese lesson names its table in Vietnamese', () => {
    const q1 = loadFixture('q1-v4', 'vi') as DraftFixture;
    const { units } = loadFixture('source', 'vi') as unknown as { units: UnitDoc[] };
    const draft = { ...q1, dependencyManifest: { ...q1.dependencyManifest, sourceUnitIds: ['table 8.1'] } };
    expect((withQ1Table(draft, units, 'vi').taskBody!.material as { table: { sourceRef: string } }).table.sourceRef).toBe('B\u1ea3ng 8.1');
    const bare = (list: UnitDoc[]) => list.map((u) => (u.id === 'table 8.1' ? { ...u, text: '', figure: { dataTable: u.figure!.dataTable! } } : u));
    expect((withQ1Table(draft, bare(units), 'vi').taskBody!.material as { table: { caption: string } }).table.caption).toBe('B\u1ea3ng 8.1');
    const english = (loadFixture('source', 'en') as unknown as { units: UnitDoc[] }).units;
    expect((withQ1Table(draft, bare(english), 'en').taskBody!.material as { table: { caption: string } }).table.caption).toBe('Table 8.1');
  });

  it('a body with no material fields gets no material check', () => {
    expect(material('Q3', { options: [{ optionId: 'o' }] }, ['x'])).toBeUndefined();
  });

  it('the generator schema accepts the material fields and still needs the rule fields', () => {
    const q = (name: 'q2' | 'q3' | 'q4-v4' | 'q5') => loadFixture(name, 'en') as DraftFixture;
    const withRule = (slot: 'Q2' | 'Q3' | 'Q4' | 'Q5', draft: DraftFixture) => generatorSchema(slot).safeParse({ draft, ruleBundle: loadFixture(`rule-bundles/${slot.toLowerCase()}` as 'rule-bundles/q2', 'en') });
    const pairs = [['Q2', 'q2', 'acceptedOrders'], ['Q3', 'q3', 'supportedReasons'], ['Q4', 'q4-v4', 'slotFits'], ['Q5', 'q5', 'keywordPartitions']] as const;
    for (const [slot, name, rule] of pairs) {
      expect(withRule(slot, q(name)).success).toBe(true);
      const stripped = { ...q(name), taskBody: { ...q(name).taskBody, [rule]: undefined } };
      expect(withRule(slot, stripped as DraftFixture).success).toBe(false);
    }
    expect(JSON.stringify(q('q2').taskBody)).toContain('sourceLine');
  });
});

describe('translateTask', () => {
  const q5 = loadFixture('q5', 'en') as DraftFixture;
  const texts = studentTexts(q5);
  const keywords = { training: ['đào tạo'] };
  const translator = { texts: texts.map((text) => `vi ${text}`), keywords };
  const run = async (genai: StubGenai, contentLocale = 'en') => {
    n += 1;
    const id = `les_${schoolId}_t${n}`;
    lessons.push(id);
    const deps = { db: live.db, bucket: live.bucket, genai, config: testWorkerConfig(), loadFixture };
    await translateTask({ deps, lesson: { id, contentLocale } }, q5, 'tdr_1');
    return (await live.db.doc(`lessons/${id}/taskTranslations/Q5`).get()).data()!;
  };

  it('stores pairs and keywords, translator then check', async () => {
    const genai = stubGenai({ translator, translationCheck: { findings: [] } });
    const saved = await run(genai);
    expect(genai.calls.map((c) => c.role)).toEqual(['translator', 'translationCheck']);
    expect(saved).toMatchObject({ slot: 'Q5', draftId: 'tdr_1', locale: 'vi', status: 'READY', keywords, version: 1 });
    expect(saved.texts[0]).toEqual({ from: texts[0], to: `vi ${texts[0]}` });
  });

  it('a Vietnamese lesson translates into English', async () => {
    expect((await run(stubGenai({ translator, translationCheck: { findings: [] } }), 'vi')).locale).toBe('en');
  });

  it('a reply with the wrong number of strings stores FAILED and no pairs', async () => {
    const saved = await run(stubGenai({ translator: { texts: ['one'], keywords }, translationCheck: { findings: [] } }));
    expect(saved).toMatchObject({ status: 'FAILED', texts: [] });
  });

  it('a blocker finding stores BLOCKED, a review finding NEEDS_REVIEW', async () => {
    const finding = (status: string) => ({ findings: [{ status, findingCode: 'NUMBER_CHANGED', text: texts[0], explanationForTeacher: 'x' }] });
    expect((await run(stubGenai({ translator, translationCheck: finding('BLOCKER') }))).status).toBe('BLOCKED');
    expect((await run(stubGenai({ translator, translationCheck: finding('REVIEW_REQUIRED') }))).status).toBe('NEEDS_REVIEW');
  });

  it('every write raises the version', async () => {
    n += 1;
    const id = `les_${schoolId}_t${n}`;
    lessons.push(id);
    const deps = { db: live.db, bucket: live.bucket, genai: stubGenai({ translator, translationCheck: { findings: [] } }), config: testWorkerConfig(), loadFixture };
    await translateTask({ deps, lesson: { id, contentLocale: 'en' } }, q5, 'tdr_1');
    await translateTask({ deps, lesson: { id, contentLocale: 'en' } }, q5, 'tdr_1');
    expect((await live.db.doc(`lessons/${id}/taskTranslations/Q5`).get()).data()?.version).toBe(2);
  });

  it('a late result for a replaced draft is dropped', async () => {
    n += 1;
    const id = `les_${schoolId}_t${n}`;
    lessons.push(id);
    await live.db.doc(`lessons/${id}`).set({ schoolId, currentTaskDraftIds: { Q5: 'tdr_2' } });
    const deps = { db: live.db, bucket: live.bucket, genai: stubGenai({ translator, translationCheck: { findings: [] } }), config: testWorkerConfig(), loadFixture };
    await translateTask({ deps, lesson: { id, contentLocale: 'en' } }, q5, 'tdr_1');
    expect((await live.db.doc(`lessons/${id}/taskTranslations/Q5`).get()).exists).toBe(false);
  });

  it('a late result is dropped if a teacher changed the translation meanwhile', async () => {
    n += 1;
    const id = `les_${schoolId}_t${n}`;
    lessons.push(id);
    const ref = live.db.doc(`lessons/${id}/taskTranslations/Q5`);
    await ref.set({ slot: 'Q5', draftId: 'tdr_1', version: 1, status: 'WORKING', texts: [{ from: 'x', to: 'lời cô' }], keywords: {}, findings: [] });
    const genai = stubGenai({ translator, translationCheck: async () => { await ref.update({ version: 5 }); return { findings: [] }; } });
    const deps = { db: live.db, bucket: live.bucket, genai, config: testWorkerConfig(), loadFixture };
    await translateTask({ deps, lesson: { id, contentLocale: 'en' } }, q5, 'tdr_1');
    expect((await ref.get()).data()?.texts).toEqual([{ from: 'x', to: 'lời cô' }]);
  });

  it('findings get a code unique to this version, so an old acceptance cannot clear them', async () => {
    const finding = { status: 'REVIEW_REQUIRED', findingCode: 'SHIFT', text: 'a', explanationForTeacher: 'x' };
    const saved = await run(stubGenai({ translator, translationCheck: { findings: [finding, finding] } }));
    expect(new Set(saved.findings.map((f: { findingCode: string }) => f.findingCode)).size).toBe(2);
    expect(saved.findings[0].findingCode).toContain('v1');
  });

  it('a changed template token is a blocker', async () => {
    const q4 = { ...q5, slot: 'Q4', questionStem: 'Choose [shown] now', challengeCandidates: q5.challengeCandidates, feedback: [], taskBody: {} } as DraftFixture;
    n += 1;
    const id = `les_${schoolId}_t${n}`;
    lessons.push(id);
    const genai = stubGenai({ translator: { texts: studentTexts(q4).map((text) => text.replace('[shown]', '[hiện]')), keywords: {} }, translationCheck: { findings: [] } });
    await translateTask({ deps: { db: live.db, bucket: live.bucket, genai, config: testWorkerConfig(), loadFixture }, lesson: { id, contentLocale: 'en' } }, q4, 'tdr_1');
    expect((await live.db.doc(`lessons/${id}/taskTranslations/Q4`).get()).data()?.status).toBe('BLOCKED');
  });

  it('a failed recheck keeps the teacher wording', async () => {
    n += 1;
    const id = `les_${schoolId}_t${n}`;
    lessons.push(id);
    const genai = stubGenai({ translator, translationCheck: () => { throw new Error('down'); } });
    const texts = studentTexts(q5).map((from) => ({ from, to: 'lời cô' }));
    await translateTask({ deps: { db: live.db, bucket: live.bucket, genai, config: testWorkerConfig(), loadFixture }, lesson: { id, contentLocale: 'en' } }, q5, 'tdr_1', { texts, keywords });
    expect((await live.db.doc(`lessons/${id}/taskTranslations/Q5`).get()).data()).toMatchObject({ status: 'FAILED', texts, keywords });
  });

  it('a blank translated keyword is refused, because it would match every answer', async () => {
    const saved = await run(stubGenai({ translator: { texts: translator.texts, keywords: { training: [''] } }, translationCheck: { findings: [] } }));
    expect(saved.status).toBe('FAILED');
  });

  it('a failed check stores FAILED, so an unchecked translation cannot be approved', async () => {
    const saved = await run(stubGenai({ translator, translationCheck: () => { throw new Error('down'); } }));
    expect(saved).toMatchObject({ status: 'FAILED', texts: [] });
  });
});

describe('TRANSLATE jobs', () => {
  const q1 = loadFixture('q1-v4', 'en') as DraftFixture;
  const bundle = loadFixture('rule-bundles/q1', 'en');
  const pass = ['QG1', 'QG2', 'QG3', 'QG4', 'QG5', 'QG6'].map((gateId) => ({ gateId, status: 'PASS', findingCodes: [], sourceRefs: [], affectedArtifactIds: [], explanationForTeacher: 'x', overridable: false }));
  const translated = () => ({ texts: studentTexts(q1).map((text) => `vi ${text}`), keywords: {} });

  const drafted = async () => {
    const context = await setup({ stage: 'GENERATE_PREVIEW' });
    await live.db.doc(`lessons/${context.lessonId}/sourceUnits/p1-1`).set({ text: q1.answerOptions!.map((a) => a.text).join(' ') + q1.generatedE!.map((e) => e.text).join(' ') });
    await seedTableUnit(context.lessonId);
    await live.db.doc(`jobs/${context.jobId}`).update({ type: 'GENERATE', targetIds: ['Q1'] });
    await worker(stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: { gates: pass }, translator: translated(), translationCheck: { findings: [] } })).runJob(context.jobId);
    const translateId = `${context.jobId}_t`;
    jobs.push(translateId);
    return { ...context, translateId };
  };

  it('a job that dies while translating leaves FAILED, not WORKING', async () => {
    const { lessonId, translateId } = await drafted();
    const ref = live.db.doc(`lessons/${lessonId}/taskTranslations/Q1`);
    await ref.update({ status: 'WORKING' });
    await live.db.doc(`jobs/${translateId}`).set({ schoolId, lessonId, type: 'TRANSLATE', status: 'QUEUED', steps: [], targetIds: ['Q1'] });
    await worker(stubGenai(), { config: testWorkerConfig({ deadlineMs: -1 }) }).runJob(translateId);
    expect((await ref.get()).data()?.status).toBe('FAILED');
  });

  it('a seeded lesson never runs a translation job', async () => {
    const { lessonId, translateId } = await drafted();
    await live.db.doc(`lessons/${lessonId}`).update({ aiMode: 'SEEDED' });
    await live.db.doc(`jobs/${translateId}`).set({ schoolId, lessonId, type: 'TRANSLATE', status: 'QUEUED', steps: [], targetIds: ['Q1'] });
    const genai = stubGenai();
    await worker(genai).runJob(translateId);
    expect(genai.calls).toEqual([]);
  });

  it('a retry translates the task again', async () => {
    const { lessonId, translateId } = await drafted();
    await live.db.doc(`jobs/${translateId}`).set({ schoolId, lessonId, type: 'TRANSLATE', status: 'QUEUED', steps: [], targetIds: ['Q1'] });
    const genai = stubGenai({ translator: translated(), translationCheck: { findings: [] } });
    await worker(genai).runJob(translateId);
    expect(genai.calls.map((c) => c.role)).toEqual(['translationCheck']);
  });

  it('a retry on a blocked translation starts over', async () => {
    const { lessonId, translateId } = await drafted();
    await live.db.doc(`lessons/${lessonId}/taskTranslations/Q1`).update({ status: 'WORKING' });
    await live.db.doc(`jobs/${translateId}`).set({ schoolId, lessonId, type: 'TRANSLATE', status: 'QUEUED', steps: [], targetIds: ['Q1'], fresh: true });
    const genai = stubGenai({ translator: translated(), translationCheck: { findings: [] } });
    await worker(genai).runJob(translateId);
    expect(genai.calls.map((c) => c.role)).toEqual(['translator', 'translationCheck']);
  });

  it('a recheck keeps the teacher wording and calls only the check', async () => {
    const { lessonId, translateId } = await drafted();
    const ref = live.db.doc(`lessons/${lessonId}/taskTranslations/Q1`);
    const texts = (await ref.get()).data()!.texts as { from: string; to: string }[];
    await ref.update({ texts: texts.map((pair, index) => (index === 0 ? { ...pair, to: 'Lời của cô' } : pair)), status: 'WORKING' });
    await live.db.doc(`jobs/${translateId}`).set({ schoolId, lessonId, type: 'TRANSLATE', status: 'QUEUED', steps: [], targetIds: ['Q1'], recheck: true });
    const genai = stubGenai({ translationCheck: { findings: [] } });
    await worker(genai).runJob(translateId);
    expect(genai.calls.map((c) => c.role)).toEqual(['translationCheck']);
    expect((await ref.get()).data()).toMatchObject({ status: 'READY' });
    expect((await ref.get()).data()!.texts[0].to).toBe('Lời của cô');
  });
});

describe('live GENERATE and RERUN', () => {
  const q1 = loadFixture('q1-v4', 'en') as DraftFixture;
  const bundle = loadFixture('rule-bundles/q1', 'en');
  const gates = (status: string) => ['QG1', 'QG2', 'QG3', 'QG4', 'QG5', 'QG6'].map((gateId) => ({ gateId, status, findingCodes: [], sourceRefs: [], affectedArtifactIds: [], explanationForTeacher: 'x', overridable: status === 'REVIEW_REQUIRED' }));

  const setupGenerate = async () => {
    const context = await setup({ stage: 'GENERATE_PREVIEW' });
    await live.db.doc(`lessons/${context.lessonId}/sourceUnits/p1-1`).set({ text: q1.answerOptions!.map((a) => a.text).join(' ') + q1.generatedE!.map((e) => e.text).join(' ') });
    await seedTableUnit(context.lessonId);
    await live.db.doc(`jobs/${context.jobId}`).update({ type: 'GENERATE', targetIds: ['Q1'] });
    return context;
  };

  it('LIVE GENERATE calls generator then xreason, separately', async () => {
    const genai = stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: { gates: gates('PASS') } });
    const { lessonId, jobId } = await setupGenerate();
    await worker(genai).runJob(jobId);
    const draftId = (await live.db.doc(`lessons/${lessonId}`).get()).data()?.currentTaskDraftIds.Q1;
    expect((await live.db.doc(`lessons/${lessonId}/taskDrafts/${draftId}`).get()).data()?.status).toBe('MACHINE_PASS');
    expect(genai.calls.map((c) => c.role).slice(0, 2)).toEqual(['generator', 'xreason']);
    expect(textOf(roleCalls(genai, 'xreason')[0]!)).not.toContain('supportExtentRationaleX');
  });

  describe('Q1 chart table', () => {
    const table = [['Sector', '2010', '2021'], ['Farming', '49.5', '29.1'], ['Industry', '21.0', '33.1']];
    const unit = (text: string, dataTable?: string[][], altText = 'Table 8.1', span: object = { page: 1, table: '8.1' }) => ({ text, span, ...(dataTable ? { figure: { altText, dataTable: encodeNested(dataTable) } } : {}) });
    const run = async (units: Record<string, object>, ids: string[]) => {
      const draft = structuredClone(q1);
      delete draft.taskBody;
      draft.dependencyManifest.sourceUnitIds = ids;
      const { lessonId, jobId } = await setupGenerate();
      for (const [id, doc] of Object.entries(units)) await live.db.doc(`lessons/${lessonId}/sourceUnits/${id}`).set(doc);
      await worker(stubGenai({ generator: { draft, ruleBundle: bundle }, xreason: { gates: gates('PASS') }, translator: translated(), translationCheck: { findings: [] } })).runJob(jobId);
      return (await draftOf(lessonId)).draft;
    };

    it('is the sample lesson table when its unit is listed', async () => {
      const { lessonId, jobId } = await setupGenerate();
      await worker(stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: { gates: gates('PASS') }, translator: translated(), translationCheck: { findings: [] } })).runJob(jobId);
      const { table } = (await draftOf(lessonId)).draft.taskBody.material;
      expect(table).toMatchObject({ caption: 'Table 8.1. Employed workers in Vietnam by economic sector, 2010\u20132021 (%)', sourceRef: 'Table 8.1', columns: ['2010', '2021'] });
      expect(table.rows).toHaveLength(3);
    });

    it('is filled from the first listed unit that gives a table', async () => {
      const text = 'Farming 49.5 29.1 Industry 21.0 33.1';
      const draft = await run({ 'p1-2': unit('Words only 49.5'), 't1-2': unit(text, [['a', 'b'], ['x', 'y']], 'Bad'), 't1-1': unit(text, table) }, ['p1-2', 't1-2', 't1-1']);
      expect(draft.taskBody.material.table).toEqual(tableMaterial(table, 'Table 8.1', 'Table 8.1', 'en'));
    });

    it('gets no material when no listed unit has a usable table', async () => {
      const draft = await run({ 't1-1': unit('Farming 49.5', [['a', 'b'], ['x', 'y']]) }, ['t1-1']);
      expect(draft.taskBody?.material).toBeUndefined();
    });

    it('never keeps a table the model wrote itself', async () => {
      const own = structuredClone(q1);
      own.dependencyManifest.sourceUnitIds = ['p1-1'];
      expect(own.taskBody?.material).toBeDefined();
      const { lessonId, jobId } = await setupGenerate();
      await worker(stubGenai({ generator: { draft: own, ruleBundle: bundle }, xreason: { gates: gates('PASS') }, translator: translated(), translationCheck: { findings: [] } })).runJob(jobId);
      expect((await draftOf(lessonId)).draft.taskBody?.material).toBeUndefined();
    });

    it('survives a recheck of the saved draft', async () => {
      const draft = structuredClone(q1);
      delete draft.taskBody;
      draft.dependencyManifest.sourceUnitIds = ['t1-1'];
      const { lessonId, jobId } = await setupGenerate();
      await live.db.doc(`lessons/${lessonId}/sourceUnits/t1-1`).set(unit('Farming 49.5 29.1', table));
      await worker(stubGenai({ generator: { draft, ruleBundle: bundle }, xreason: { gates: gates('PASS') }, translator: translated(), translationCheck: { findings: [] } })).runJob(jobId);
      const { draftId } = await draftOf(lessonId);
      const rerunId = `${jobId}_t`;
      jobs.push(rerunId);
      await live.db.doc(`jobs/${rerunId}`).set({ schoolId, lessonId, type: 'RERUN', status: 'QUEUED', steps: [], targetIds: [draftId], edit: { editScope: 'CONTENT', payload: { optionId: 'A2', text: 'x' } } });
      await worker(stubGenai({ xreason: { gates: gates('PASS') }, translator: translated(), translationCheck: { findings: [] } })).runJob(rerunId);
      const after = (await live.db.doc(`lessons/${lessonId}/taskDrafts/${draftId}`).get()).data()!;
      expect(after.taskBody.material.table.rows).toHaveLength(2);
    });
  });

  describe('material on a recheck', () => {
    const q2 = loadFixture('q2', 'en') as DraftFixture;
    const q2Bundle = loadFixture('rule-bundles/q2', 'en');
    const lines = (q2.taskBody!.cards as { sourceLine: string }[]).map((c) => c.sourceLine);
    type Check = { checkId: string; status: string; affectedIds: string[] };
    const generateDraft = async (draft: DraftFixture, slot: 'Q1' | 'Q2' | 'Q3', ruleBundle: unknown = slot === 'Q2' ? q2Bundle : bundle) => {
      const { lessonId, jobId } = await setupGenerate();
      await live.db.doc(`jobs/${jobId}`).update({ targetIds: [slot] });
      await live.db.doc(`lessons/${lessonId}/sourceUnits/p9-9`).set({ text: lines.join(' ') });
      await worker(stubGenai({ generator: { draft, ruleBundle }, xreason: { gates: gates('PASS') }, translator: translated(), translationCheck: { findings: [] } })).runJob(jobId);
      const draftId = (await live.db.doc(`lessons/${lessonId}`).get()).data()?.currentTaskDraftIds[slot] as string;
      const stored = async () => decodeNested((await live.db.doc(`lessons/${lessonId}/taskDrafts/${draftId}`).get()).data()!);
      const report = async () => (await live.db.doc(`lessons/${lessonId}/validationReports/${(await stored()).latestValidationReportId}`).get()).data()!.deterministic as Check[];
      return { lessonId, jobId, draftId, stored, report };
    };
    /** `spoil` writes bad material into the saved draft, as a draft saved before the material was cleaned would hold it. */
    const rerunReport = async (draft: DraftFixture, slot: 'Q1' | 'Q2', rerun: { config?: Partial<ReturnType<typeof testWorkerConfig>>; extraUnit?: boolean; spoil?: (body: { cards: Record<string, unknown>[] }) => void } = {}) => {
      const { lessonId, jobId, draftId, stored, report } = await generateDraft(draft, slot);
      if (rerun.spoil) {
        const body = (await stored()).taskBody;
        rerun.spoil(body);
        await live.db.doc(`lessons/${lessonId}/taskDrafts/${draftId}`).update({ taskBody: encodeNested(body) });
      }
      const rerunId = `${jobId}_m`;
      jobs.push(rerunId);
      await live.db.doc(`jobs/${rerunId}`).set({ schoolId, lessonId, type: 'RERUN', status: 'QUEUED', steps: [], targetIds: [draftId] });
      if (rerun.extraUnit) await live.db.doc(`lessons/${lessonId}/sourceUnits/no-text`).set({ unitType: 'FACT' });
      await worker(stubGenai({ xreason: { gates: gates('PASS') }, translator: translated(), translationCheck: { findings: [] } }), rerun.config ? { config: testWorkerConfig(rerun.config) } : {}).runJob(rerunId);
      return Object.assign(await report(), { stored });
    };
    const madeUp = (body: { cards: Record<string, unknown>[] }) => {
      body.cards[0]!.sourceLine = 'A sentence the lesson never says.';
    };
    const lessonMaterial = (checks: Check[]) => checks.find((c) => c.checkId === 'LESSON_MATERIAL');

    it('a draft with one bad Q2 line is saved without that card\'s material and is not blocked', async () => {
      const bad = structuredClone(q2);
      madeUp(bad.taskBody as { cards: Record<string, unknown>[] });
      const { stored, report } = await generateDraft(bad, 'Q2');
      const draft = await stored();
      expect(draft.status).toBe('MACHINE_PASS');
      const [first, ...others] = draft.taskBody.cards as Record<string, unknown>[];
      expect(first).not.toHaveProperty('sourceLine');
      expect(first).not.toHaveProperty('keyPhrase');
      expect(first).not.toHaveProperty('ask');
      expect(others.every((card) => typeof card.sourceLine === 'string')).toBe(true);
      expect(lessonMaterial(await report())).toMatchObject({ status: 'PASS', affectedIds: ['Q2_LINE_NOT_IN_SOURCE'] });
    });

    it('an over-long gains array is trimmed and the draft generates', async () => {
      const q3 = structuredClone(loadFixture('q3', 'en') as DraftFixture);
      (q3.taskBody!.options as { gains: string[] }[])[0]!.gains = ['one', 'two', 'three', 'four'];
      const { jobId, stored } = await generateDraft(q3, 'Q3', loadFixture('rule-bundles/q3', 'en'));
      expect(await job(jobId)).toMatchObject({ status: 'DONE' });
      const draft = await stored();
      expect((draft.taskBody.options as { gains: string[] }[])[0]!.gains).toEqual(['one', 'two', 'three']);
      expect(draft.status).toBe('MACHINE_PASS');
    });

    it('a Q2 line missing from the units is taken out on a recheck, and the draft is not blocked', async () => {
      const checks = await rerunReport(q2, 'Q2', { spoil: madeUp });
      expect(lessonMaterial(checks)).toMatchObject({ status: 'PASS', affectedIds: ['Q2_LINE_NOT_IN_SOURCE'] });
      const draft = await checks.stored();
      expect((draft.taskBody.cards as Record<string, unknown>[])[0]).not.toHaveProperty('sourceLine');
      expect(draft.status).toBe('MACHINE_PASS');
    });

    it('a made-up Q2 line is taken out when the rerun is not on the live path (LIVE_DISABLED)', async () => {
      const checks = await rerunReport(q2, 'Q2', { config: { seededAi: true }, spoil: madeUp });
      expect(lessonMaterial(checks)).toMatchObject({ status: 'PASS', affectedIds: ['Q2_LINE_NOT_IN_SOURCE'] });
      expect(((await checks.stored()).taskBody.cards as Record<string, unknown>[])[0]).not.toHaveProperty('sourceLine');
    });

    it('a unit with no text does not break a recheck', async () => {
      const checks = await rerunReport(q2, 'Q2', { extraUnit: true });
      expect(checks.find((c) => c.checkId === 'LESSON_MATERIAL')).toMatchObject({ status: 'PASS' });
    });

    it('a good Q2 passes on a recheck', async () => {
      const checks = await rerunReport(q2, 'Q2');
      expect(checks.find((c) => c.checkId === 'LESSON_MATERIAL')).toMatchObject({ status: 'PASS' });
    });

    it('a recheck still does not run the new-facts check', async () => {
      const checks = await rerunReport(q1, 'Q1');
      expect(checks.map((c) => c.checkId)).not.toContain('NEW_FACTS');
    });
  });

  it('LIVE GENERATE fills the evidence column from QG2', async () => {
    const reviewed = gates('PASS').map((gate) => (gate.gateId === 'QG2' ? { ...gate, status: 'BLOCKER', overridable: false, sourceRefs: ['p1-1', 'p2-3'], explanationForTeacher: 'The source does not refute A2.' } : gate));
    const { lessonId, jobId } = await setupGenerate();
    await worker(stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: { gates: reviewed } })).runJob(jobId);
    expect((await live.db.doc(`lessons/${lessonId}/taskSufficiency/Q1`).get()).data()).toMatchObject({ slot: 'Q1', assessment: 'INSUFFICIENT', sourceRefs: 'p1-1 · p2-3', explanationForTeacher: 'The source does not refute A2.' });
  });

  it('a task the AI cannot draft does not stop the next one', async () => {
    const inner = stubGenai({ xreason: { gates: gates('PASS') } });
    const genai: StubGenai = {
      ...inner,
      generate: async (request) => {
        if (request.role === 'generator' && JSON.stringify(request.parts).includes('Task slot: Q1')) throw new Error('down');
        return request.role === 'generator' ? JSON.stringify(forSlot(request)) : inner.generate(request);
      },
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { lessonId, jobId } = await setupGenerate();
    await live.db.doc(`jobs/${jobId}`).update({ targetIds: ['Q1', 'Q2'] });
    await worker(genai).runJob(jobId);
    expect(await job(jobId)).toMatchObject({ status: 'FAILED', error: { code: 'AI_FAILED' } });
    expect(Object.keys((await live.db.doc(`lessons/${lessonId}`).get()).data()?.currentTaskDraftIds)).toEqual(['Q2']);
    expect(warn).toHaveBeenCalledWith(JSON.stringify({ event: 'AI_ATTEMPT_FAILED', role: 'generator', attempt: 2, failure: 'CALL_FAILED', reason: 'ERROR', message: 'down' }));
    warn.mockRestore();
  });

  const translated = () => ({ texts: studentTexts(q1).map((text) => `vi ${text}`), keywords: {} });

  it('LIVE GENERATE translates each task it drafts', async () => {
    const genai = stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: { gates: gates('PASS') }, translator: translated(), translationCheck: { findings: [] } });
    const { lessonId, jobId } = await setupGenerate();
    await worker(genai).runJob(jobId);
    expect((await live.db.doc(`lessons/${lessonId}/taskTranslations/Q1`).get()).data()).toMatchObject({ status: 'READY', locale: 'vi' });
    expect(await job(jobId)).toMatchObject({ status: 'DONE' });
  });

  it('a failed translation leaves the draft and the job done, ready to retry', async () => {
    const genai = stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: { gates: gates('PASS') }, translator: () => { throw new Error('down'); } });
    const { lessonId, jobId } = await setupGenerate();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await worker(genai).runJob(jobId);
    warn.mockRestore();
    expect((await live.db.doc(`lessons/${lessonId}/taskTranslations/Q1`).get()).data()).toMatchObject({ status: 'FAILED' });
    expect((await live.db.doc(`lessons/${lessonId}`).get()).data()?.currentTaskDraftIds.Q1).toBeDefined();
    expect(await job(jobId)).toMatchObject({ status: 'DONE' });
  });

  it('the translation is marked as working before the draft can be approved', async () => {
    const statuses: unknown[] = [];
    const { lessonId, jobId } = await setupGenerate();
    const inner = stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: { gates: gates('PASS') }, translator: translated(), translationCheck: { findings: [] } });
    const genai: StubGenai = {
      ...inner,
      generate: async (request) => {
        if (request.role === 'xreason') statuses.push((await live.db.doc(`lessons/${lessonId}/taskTranslations/Q1`).get()).data()?.status);
        return inner.generate(request);
      },
    };
    await worker(genai).runJob(jobId);
    expect(statuses).toEqual(['WORKING']);
  });

  it('a job over its limit stops between AI calls', async () => {
    const genai = stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: { gates: gates('PASS') } });
    const { lessonId, jobId } = await setupGenerate();
    let checks = 0;
    await worker(genai, { beforeStep: async () => { checks += 1; if (checks > 1) await new Promise((resolve) => setTimeout(resolve, 30)); } , config: testWorkerConfig({ deadlineMs: 0 }) }).runJob(jobId);
    expect(await job(jobId)).toMatchObject({ status: 'TIMED_OUT' });
    expect(roleCalls(genai, 'xreason')).toHaveLength(0);
    expect((await live.db.doc(`lessons/${lessonId}/taskTranslations/Q1`).get()).data()?.status ?? 'FAILED').toBe('FAILED');
  });

  it('a cancelled job stays cancelled', async () => {
    const genai = stubGenai({ generator: () => { void live.db.doc(`jobs/${cancelledJob}`).update({ status: 'CANCELLED' }); return { draft: q1, ruleBundle: bundle }; }, xreason: { gates: gates('PASS') } });
    const { jobId } = await setupGenerate();
    cancelledJob = jobId;
    await worker(genai).runJob(jobId);
    expect((await job(jobId)).status).toBe('CANCELLED');
  });

  it('a hung AI call counts as failed', async () => {
    const genai: StubGenai = { calls: [], generate: () => new Promise(() => {}) };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(generateStructured(genai, testWorkerConfig({ aiCallTimeoutMs: 5 }), { role: 'xreason', schema: z.object({}) })).rejects.toThrow('AI_FAILED');
    warn.mockRestore();
  });

  const q2 = { draft: loadFixture('q2', 'en'), ruleBundle: loadFixture('rule-bundles/q2', 'en') };
  const forSlot = (request: { parts: unknown }) => (JSON.stringify(request.parts).includes('Task slot: Q2') ? q2 : { draft: q1, ruleBundle: bundle });

  it('tasks are drafted at the same time, not one after another', async () => {
    let started = 0;
    let release!: () => void;
    const both = new Promise<void>((resolve) => { release = resolve; });
    const inner = stubGenai({ xreason: { gates: gates('PASS') }, translator: translated(), translationCheck: { findings: [] } });
    const genai: StubGenai = {
      ...inner,
      generate: async (request) => {
        if (request.role === 'generator') {
          started += 1;
          if (started === 2) release();
          await both;
          return JSON.stringify(forSlot(request));
        }
        return inner.generate(request);
      },
    };
    const { jobId } = await setupGenerate();
    await live.db.doc(`jobs/${jobId}`).update({ targetIds: ['Q1', 'Q2'] });
    await worker(genai).runJob(jobId);
    expect(started).toBe(2);
  }, 20_000);

  it('an edit retranslates only new wording and keeps the other pairs', async () => {
    const genai = stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: { gates: gates('PASS') }, translator: translated(), translationCheck: { findings: [] } });
    const { lessonId, jobId } = await setupGenerate();
    await worker(genai).runJob(jobId);
    const draftId = (await live.db.doc(`lessons/${lessonId}`).get()).data()?.currentTaskDraftIds.Q1 as string;
    const ref = live.db.doc(`lessons/${lessonId}/taskDrafts/${draftId}`);
    await ref.update({ questionStem: 'A rewritten question' });
    const rerunId = `${jobId}_e`;
    jobs.push(rerunId);
    await live.db.doc(`jobs/${rerunId}`).set({ schoolId, lessonId, type: 'RERUN', status: 'QUEUED', steps: [], targetIds: [draftId] });
    const again = stubGenai({ xreason: { gates: gates('PASS') }, translator: { texts: ['vi rewritten'], keywords: {} }, translationCheck: { findings: [] } });
    await worker(again).runJob(rerunId);
    expect(textOf(roleCalls(again, 'translator')[0]!)).toContain('{"texts":["A rewritten question"]');
    const saved = (await live.db.doc(`lessons/${lessonId}/taskTranslations/Q1`).get()).data()!;
    expect(saved.texts).toContainEqual({ from: 'A rewritten question', to: 'vi rewritten' });
    expect(saved.texts).toContainEqual({ from: q1.answerOptions![0]!.text, to: `vi ${q1.answerOptions![0]!.text}` });
  });

  it('LIVE VALIDATE keeps an uncertain gate REVIEW_REQUIRED', async () => {
    const genai = stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: { gates: gates('REVIEW_REQUIRED') } });
    const { lessonId, jobId } = await setupGenerate();
    await worker(genai).runJob(jobId);
    const draftId = (await live.db.doc(`lessons/${lessonId}`).get()).data()?.currentTaskDraftIds.Q1;
    expect((await live.db.doc(`lessons/${lessonId}/taskDrafts/${draftId}`).get()).data()?.status).toBe('REVIEW_REQUIRED');
  });

  it('LIVE GENERATE rejects a draft that adds a new fact', async () => {
    const draft = structuredClone(q1);
    draft.answerOptions![1]!.text = 'The share fell by 77 percent.';
    const genai = stubGenai({ generator: { draft, ruleBundle: bundle }, xreason: { gates: gates('PASS') } });
    const { lessonId, jobId } = await setupGenerate();
    await worker(genai).runJob(jobId);
    const draftId = (await live.db.doc(`lessons/${lessonId}`).get()).data()?.currentTaskDraftIds.Q1;
    expect((await live.db.doc(`lessons/${lessonId}/taskDrafts/${draftId}`).get()).data()?.status).toBe('BLOCKED');
  });

  it('LIVE rerun failure returns REVIEW_REQUIRED Needs teacher review', async () => {
    const genai = stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: { gates: gates('PASS') } });
    const { lessonId, jobId } = await setupGenerate();
    await worker(genai).runJob(jobId);
    const draftId = (await live.db.doc(`lessons/${lessonId}`).get()).data()?.currentTaskDraftIds.Q1 as string;
    const rerunId = `${jobId}_r`;
    jobs.push(rerunId);
    await live.db.doc(`jobs/${rerunId}`).set({ schoolId, lessonId, type: 'RERUN', status: 'QUEUED', steps: [], targetIds: [draftId], edit: { editScope: 'CONTENT', payload: { optionId: 'A2', text: 'x' } } });
    const failing = stubGenai({ xreason: () => { throw new Error('down'); } });
    await worker(failing).runJob(rerunId);
    const draft = (await live.db.doc(`lessons/${lessonId}/taskDrafts/${draftId}`).get()).data()!;
    expect(draft.status).toBe('REVIEW_REQUIRED');
    const report = (await live.db.doc(`lessons/${lessonId}/validationReports/${draft.latestValidationReportId}`).get()).data()!;
    expect(report.gates[0].explanationForTeacher).toBe('Needs teacher review');
  });

  const busyError = () => Object.assign(new Error('busy'), { status: 429 });
  const quiet = () => ({ warn: vi.spyOn(console, 'warn').mockImplementation(() => {}), error: vi.spyOn(console, 'error').mockImplementation(() => {}) });
  const draftOf = async (lessonId: string) => {
    const draftId = (await live.db.doc(`lessons/${lessonId}`).get()).data()?.currentTaskDraftIds?.Q1 as string;
    return { draftId, draft: (await live.db.doc(`lessons/${lessonId}/taskDrafts/${draftId}`).get()).data()! };
  };

  it('a busy check shows its wait on the job, then clears it', async () => {
    const { jobId } = await setupGenerate();
    const inner = stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: { gates: gates('PASS') }, translator: translated(), translationCheck: { findings: [] } });
    let checks = 0;
    let during: unknown;
    const genai: StubGenai = {
      ...inner,
      generate: async (request) => {
        if (request.role === 'xreason') {
          checks += 1;
          if (checks === 1) throw busyError();
          during = (await job(jobId)).waits;
        }
        return inner.generate(request);
      },
    };
    const spies = quiet();
    await worker(genai).runJob(jobId);
    spies.warn.mockRestore();
    spies.error.mockRestore();
    expect(during).toMatchObject({ 'draft Q1': { step: 'draft Q1', attempt: 2, of: 4 } });
    const after = await job(jobId);
    expect(after.status).toBe('DONE');
    expect(after.waits?.['draft Q1']).toBeUndefined();
  });

  it('a draft whose check never finished is marked FAILED', async () => {
    const genai = stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: () => { throw busyError(); } });
    const { lessonId, jobId } = await setupGenerate();
    const spies = quiet();
    await worker(genai).runJob(jobId);
    spies.warn.mockRestore();
    spies.error.mockRestore();
    expect((await draftOf(lessonId)).draft.status).toBe('FAILED');
    expect(await job(jobId)).toMatchObject({ status: 'FAILED', error: { code: 'AI_BUSY' } });
  });

  it('a failed recheck of a draft with no report stays FAILED', async () => {
    const { lessonId, jobId } = await setupGenerate();
    const spies = quiet();
    await worker(stubGenai({ generator: { draft: q1, ruleBundle: bundle }, xreason: () => { throw new Error('down'); } })).runJob(jobId);
    const { draftId } = await draftOf(lessonId);
    await live.db.doc(`lessons/${lessonId}/taskDrafts/${draftId}`).update({ status: 'FAILED' });
    const rerunId = `${jobId}_nr`;
    jobs.push(rerunId);
    await live.db.doc(`jobs/${rerunId}`).set({ schoolId, lessonId, type: 'RERUN', status: 'QUEUED', steps: [], targetIds: [draftId] });
    await worker(stubGenai({ xreason: () => { throw new Error('down'); } })).runJob(rerunId);
    spies.warn.mockRestore();
    spies.error.mockRestore();
    const { draft } = await draftOf(lessonId);
    expect(draft.status).toBe('FAILED');
    expect(draft.latestValidationReportId).toBeUndefined();
    expect((await live.db.collection(`lessons/${lessonId}/validationReports`).get()).size).toBe(0);
  });

  it('a deleted job stops quietly', async () => {
    const { lessonId, jobId } = await setupGenerate();
    const genai = stubGenai({
      generator: async () => {
        await live.db.doc(`jobs/${jobId}`).delete();
        await live.db.recursiveDelete(live.db.doc(`lessons/${lessonId}`));
        return { draft: q1, ruleBundle: bundle };
      },
      xreason: { gates: gates('PASS') },
    });
    const spies = quiet();
    await expect(worker(genai).runJob(jobId)).resolves.toBeUndefined();
    expect(spies.error).not.toHaveBeenCalled();
    spies.warn.mockRestore();
    spies.error.mockRestore();
  });

  it('a job whose lesson is already gone returns without throwing', async () => {
    const { lessonId, jobId } = await setupGenerate();
    await live.db.recursiveDelete(live.db.doc(`lessons/${lessonId}`));
    const spies = quiet();
    await expect(worker(stubGenai()).runJob(jobId)).resolves.toBeUndefined();
    expect(spies.error).not.toHaveBeenCalled();
    spies.warn.mockRestore();
    spies.error.mockRestore();
  });
});

describe('generateStructured', () => {
  const schema = z.object({ ok: z.boolean() });

  it('blocks a Q3 trade-off with no reason the source supports', () => {
    const taskBody = { options: [{ optionId: 'O1' }], tradeOffs: [{ optionId: 'O1', reasons: [{ reasonId: 'R1' }, { reasonId: 'R2' }] }], supportedReasons: ['R9'] };
    const draft = { slot: 'Q3', challengeCandidates: [{ challengeId: 'FB', isNeutralFallback: true }], taskBody } as unknown as DraftFixture;
    const bundle = { slot: 'Q3', version: 1, fallbackChallengeId: 'FB', candidates: [] };
    expect(deterministicChecks(draft, bundle as never, []).find((c) => c.checkId === 'STRUCT')?.status).toBe('FAIL');
  });

  it('blocks a Q5 starter with no word list', () => {
    const bundle = { slot: 'Q5', version: 1, fallbackChallengeId: 'FB', candidates: [] };
    const check = (taskBody: object) =>
      deterministicChecks({ slot: 'Q5', challengeCandidates: [{ challengeId: 'FB', isNeutralFallback: true }], taskBody } as unknown as DraftFixture, bundle as never, []).find((c) => c.checkId === 'STRUCT')?.status;
    expect(check({ starters: [{ starterId: 's1' }], keywordPartitions: { s1: ['a'] } })).toBe('PASS');
    expect(check({ starters: [{ starterId: 's1' }], keywordPartitions: { s2: ['a'] } })).toBe('FAIL');
  });

  it('blocks a Q4 with no spare card or a blank missing from the sentence', () => {
    const bundle = { slot: 'Q4', version: 1, fallbackChallengeId: 'FB', candidates: [] };
    const check = (taskBody: object) =>
      deterministicChecks({ slot: 'Q4', challengeCandidates: [{ challengeId: 'FB', isNeutralFallback: true }], taskBody } as unknown as DraftFixture, bundle as never, []).find((c) => c.checkId === 'STRUCT')?.status;
    const good = { frame: 'It shows [a].', slots: [{ slotId: 'a' }], cards: [{ cardId: 'c1' }, { cardId: 'c2' }], slotFits: { a: ['c1'] } };
    expect(check(good)).toBe('PASS');
    expect(check({ ...good, cards: [{ cardId: 'c1' }] })).toBe('FAIL');
    expect(check({ ...good, frame: 'It shows nothing.' })).toBe('FAIL');
  });

  it('picks READER_MODEL for reader, GENERATOR_MODEL for generator, ANALYZER_MODEL for analyzer, XREASON_MODEL for xreason', () => {
    const config = testWorkerConfig({ readerModel: 'r', generatorModel: 'g', analyzerModel: 'a', xreasonModel: 'x' });
    expect(['reader', 'generator', 'analyzer', 'xreason'].map((role) => modelFor(role as 'reader', config))).toEqual(['r', 'g', 'a', 'x']);
  });

  it('reads with low thinking, analyzes with high thinking, and saves the thoughts in order', async () => {
    const inner = stubGenai({ reader: reading('en'), analyzer: analysis });
    const genai: StubGenai = {
      ...inner,
      generate: async (request) => {
        await request.onThought?.('**Checking the shares**\n\nThe figures add up.');
        await request.onThought?.('**Finding gaps**');
        return inner.generate(request);
      },
    };
    const { jobId } = await setup();
    await worker(genai).runJob(jobId);
    expect(roleCalls(inner, 'reader')[0]?.thinking).toBe('LOW');
    expect(roleCalls(inner, 'analyzer')[0]?.thinking).toBe('HIGH');
    const { trace } = await job(jobId);
    expect(trace).toMatchObject([{ step: 'claims', title: 'Checking the shares', text: 'The figures add up.' }, { step: 'claims', title: 'Finding gaps', text: '' }]);
    expect(trace[0].at).toBeGreaterThanOrEqual(0);
  });

  it('retries once on schema failure then throws AI_FAILED', async () => {
    const genai = stubGenai({ reader: { nope: 1 } });
    await expect(generateStructured(genai, testWorkerConfig(), { role: 'reader', schema })).rejects.toMatchObject({ code: 'AI_FAILED' });
    expect(genai.calls).toHaveLength(2);
  });

  it('files become fileData parts and text becomes a text part', async () => {
    const genai = stubGenai({ reader: { ok: true } });
    await generateStructured(genai, testWorkerConfig(), { role: 'reader', schema, files: [{ gcsUri: 'gs://b/f', mimeType: 'application/pdf' }], text: 'hello' });
    expect(genai.calls[0]?.parts).toContainEqual({ fileData: { fileUri: 'gs://b/f', mimeType: 'application/pdf' } });
    expect(genai.calls[0]?.parts).toContainEqual({ text: 'hello' });
  });

  const busy = () => Object.assign(new Error('busy'), { status: 429 });
  const waitFn = () => vi.fn<(wait: AiWait | null) => Promise<void>>(async () => {});
  const waitsOf = (onWait: ReturnType<typeof waitFn>) => onWait.mock.calls.map(([wait]) => (wait ? { attempt: wait.attempt, of: wait.of } : null));

  it('uses the thinking level set for each role', async () => {
    const genai = stubGenai({ generator: { ok: true }, translator: { ok: true }, xreason: { ok: true }, translationCheck: { ok: true } });
    for (const role of ['generator', 'xreason', 'translator', 'translationCheck'] as const) await generateStructured(genai, testWorkerConfig(), { role, schema });
    expect(genai.calls.map((call) => call.thinking)).toEqual(['MEDIUM', 'MEDIUM', 'LOW', 'LOW']);
  });

  it('retries a busy reply up to 4 times, then fails with AI_BUSY', async () => {
    const genai = stubGenai({ reader: () => { throw busy(); } });
    const onWait = waitFn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(generateStructured(genai, testWorkerConfig(), { role: 'reader', schema, onWait })).rejects.toMatchObject({ code: 'AI_BUSY' });
    warn.mockRestore();
    expect(genai.calls).toHaveLength(4);
    expect(waitsOf(onWait)).toEqual([{ attempt: 2, of: 4 }, { attempt: 3, of: 4 }, { attempt: 4, of: 4 }, null]);
  });

  it('a busy reply that clears on the next try succeeds', async () => {
    let calls = 0;
    const genai = stubGenai({ reader: () => { calls += 1; if (calls === 1) throw busy(); return { ok: true }; } });
    const onWait = waitFn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(generateStructured(genai, testWorkerConfig(), { role: 'reader', schema, onWait })).resolves.toEqual({ ok: true });
    warn.mockRestore();
    expect(waitsOf(onWait)).toEqual([{ attempt: 2, of: 4 }, null]);
    expect(onWait.mock.calls[0]?.[0]?.retryAt).toBeInstanceOf(Date);
  });

  it('logs why a call failed', async () => {
    const genai = stubGenai({ reader: () => { throw busy(); } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await generateStructured(genai, testWorkerConfig(), { role: 'reader', schema }).catch(() => {});
    expect(warn).toHaveBeenCalledWith(JSON.stringify({ event: 'AI_ATTEMPT_FAILED', role: 'reader', attempt: 1, failure: 'CALL_FAILED', reason: 'BUSY', status: 429, message: 'busy' }));
    warn.mockRestore();
  });
});
