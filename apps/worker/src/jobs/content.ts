import type { DocumentData, Firestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { decodeNested, encodeNested } from '@logina/db';
import {
  aggregateGates,
  canonicalHash,
  checkCoverage,
  cleanMaterial,
  detectNewFacts,
  tableMaterial,
  type ContentLocale,
  type DraftFixture,
  type LockFacts,
  type QualityGate,
  type ReportFixture,
  type RuleBundle,
} from '@logina/domain';

const SCHEMA_VERSION = 1;

type Bundle = Omit<RuleBundle, 'ruleBundleId'>;

export interface SavedDraft {
  draftId: string;
  bundleHash: string;
  ruleBundleId: string;
}

/** IDs come from the lesson, slot and version, so a retried job rewrites the same documents. */
export const draftIdFor = (lessonId: string, slot: string, draftVersion: number): string =>
  `tdr_${lessonId}_${slot}_v${draftVersion}`;

export async function saveDraft(
  db: Firestore,
  lesson: DocumentData,
  fixture: DraftFixture,
  bundle: Bundle,
  createdBy: string,
  parentDraftId?: string,
): Promise<SavedDraft> {
  const { generatedE = [], pairAlignments = [], challengeCandidates, feedback, ...fields } = fixture;
  const lessonRef = db.doc(`lessons/${lesson.id as string}`);
  const draftId = draftIdFor(lesson.id as string, fixture.slot, fixture.draftVersion);
  const draftRef = lessonRef.collection('taskDrafts').doc(draftId);

  const ruleBundleId = `rb_${draftId}`;
  const bundleHash = canonicalHash({ schemaVersion: SCHEMA_VERSION, ...bundle });
  const contentHash = canonicalHash({
    schemaVersion: SCHEMA_VERSION,
    questionStem: fixture.questionStem,
    answerOptions: fixture.answerOptions?.map((a) => ({ id: a.answerOptionId, text: a.text })),
    evidence: generatedE.map((e) => ({ id: e.generatedEId, text: e.text })),
    taskBody: fixture.taskBody,
  });

  const batch = db.batch();
  batch.set(draftRef, {
    ...encodeNested(fields),
    feedback,
    status: 'VALIDATING',
    sourceModelVersionId: lesson.currentSourceModelVersionId,
    intentVersionId: lesson.currentIntentVersionId,
    contentHash,
    createdBy,
    ruleBundleId,
    ...(parentDraftId ? { parentDraftId } : {}),
  });
  batch.set(lessonRef.collection('ruleBundles').doc(ruleBundleId), { ...bundle, hash: bundleHash });
  for (const card of generatedE) batch.set(draftRef.collection('generatedE').doc(card.generatedEId), card);
  for (const pair of pairAlignments) {
    batch.set(draftRef.collection('pairAlignments').doc(`${pair.answerOptionId}__${pair.generatedEId}`), pair);
  }
  for (const candidate of challengeCandidates) {
    batch.set(draftRef.collection('challengeCandidates').doc(candidate.challengeId), candidate);
  }
  batch.update(lessonRef, { [`currentTaskDraftIds.${fixture.slot}`]: draftId, updatedAt: FieldValue.serverTimestamp() });
  await batch.commit();
  return { draftId, bundleHash, ruleBundleId };
}

const check = (checkId: string, label: string, passed: boolean, affectedIds: string[] = []) => ({
  checkId,
  label,
  status: passed ? ('PASS' as const) : ('FAIL' as const),
  affectedIds,
});

const q1Combos = (draft: DraftFixture): LockFacts[] =>
  (draft.answerOptions ?? []).flatMap((a) =>
    (draft.generatedE ?? []).map((e) => ({ answerId: a.answerOptionId, evidenceId: e.generatedEId })),
  );

interface Q3Body {
  options?: { optionId: string }[];
  tradeOffs?: { optionId: string; reasons: { reasonId: string }[] }[];
  supportedReasons?: string[];
}

/** Every option has a cost, and every cost has a real choice of reasons with exactly one the source supports. */
const q3Structured = ({ options = [], tradeOffs = [], supportedReasons = [] }: Q3Body): boolean =>
  options.length > 0 &&
  options.every((option) => tradeOffs.some((tradeOff) => tradeOff.optionId === option.optionId)) &&
  tradeOffs.every(({ reasons }) => reasons.length >= 2 && reasons.filter((reason) => supportedReasons.includes(reason.reasonId)).length === 1);

interface Q4Body {
  frame?: string;
  slots?: { slotId: string }[];
  cards?: { cardId: string }[];
  slotFits?: Record<string, string[]>;
}

/** Every blank is in the sentence and has a card that fits, and there are more cards than blanks. */
const q4Structured = ({ frame = '', slots = [], cards = [], slotFits = {} }: Q4Body): boolean =>
  slots.length > 0 &&
  cards.length > slots.length &&
  slots.every(({ slotId }) => frame.includes(`[${slotId}]`) && cards.some(({ cardId }) => slotFits[slotId]?.includes(cardId)));

interface Q5Body {
  starters?: { starterId: string }[];
  keywordPartitions?: Record<string, string[]>;
}

/** A starter with no word list could never send a student back to the source. */
const q5Structured = ({ starters = [], keywordPartitions = {} }: Q5Body): boolean =>
  starters.length > 0 && starters.every(({ starterId }) => (keywordPartitions[starterId]?.length ?? 0) > 0);

export interface UnitDoc {
  id: string;
  text?: string;
  span?: { table?: string };
  figure?: { altText?: string; dataTable?: string[][] };
}

/**
 * Q1's chart table is written by code, never by the model: the first unit the draft depends on whose data
 * table gives a numeric table. A draft with no such unit carries no body at all.
 */
const TABLE_WORD: Record<ContentLocale, string> = { en: 'Table', vi: 'Bảng' };

export function withQ1Table(draft: DraftFixture, units: UnitDoc[], locale: ContentLocale): DraftFixture {
  let table = null;
  for (const id of draft.dependencyManifest.sourceUnitIds) {
    const unit = units.find((u) => u.id === id);
    const dataTable = unit?.figure?.dataTable;
    if (!unit || !dataTable) continue;
    /** In the lesson's own language, as the caption and the student read it. */
    const label = unit.span?.table ? `${TABLE_WORD[locale]} ${unit.span.table}` : unit.id;
    /** A table unit's text is its caption, then its rows; a first line that is not a row is the caption. */
    const [first = '', ...more] = (unit.text ?? '').split('\n');
    const caption = more.length > 0 && first.trim() !== '' && !first.includes(' | ') ? first.trim() : unit.figure?.altText?.trim() || label;
    table = tableMaterial(decodeNested(dataTable), caption, label, locale);
    if (table) break;
  }
  /** Q1's body is only its chart: any other key the model wrote would fail the strict student schema. */
  const { taskBody: _old, ...others } = draft;
  return table ? { ...others, taskBody: { material: { table } } } : others;
}

/** The checks code can settle. They run for real in every mode. */
const hasAny = (items: unknown, keys: string[]): boolean =>
  Array.isArray(items) && items.some((item) => typeof item === 'object' && item !== null && keys.some((key) => (item as Record<string, unknown>)[key] !== undefined));

/** Only the known material fields of each task count; a body with none gets no material check. */
function carriesMaterial(draft: DraftFixture): boolean {
  const body = (draft.taskBody ?? {}) as Record<string, unknown>;
  if (draft.slot === 'Q2') return hasAny(body.cards, ['sourceLine', 'keyPhrase', 'ask']);
  if (draft.slot === 'Q3') return hasAny(body.options, ['gains']);
  if (draft.slot === 'Q4') return body.checks !== undefined;
  if (draft.slot === 'Q5') return body.facts !== undefined;
  return false;
}

/**
 * Takes out optional lesson material that does not match the approved unit texts, before the draft is saved.
 * Material is optional, so it is removed, never a reason to block: `removed` goes to `deterministicChecks`.
 */
export function withCleanMaterial(draft: DraftFixture, unitTexts: string[]): { draft: DraftFixture; removed: string[] } {
  if (draft.taskBody === undefined) return { draft, removed: [] };
  const { body, removed } = cleanMaterial(draft.slot, draft.taskBody, unitTexts);
  return { draft: { ...draft, taskBody: body as DraftFixture['taskBody'] }, removed };
}

/** `removed` names the material `withCleanMaterial` took out; the new-facts check runs only with `evidenceTexts`. */
export function deterministicChecks(draft: DraftFixture, bundle: Bundle, evidenceTexts: string[], removed: string[] = []) {
  const candidates = draft.challengeCandidates;
  const fallbacks = candidates.filter((c) => c.isNeutralFallback);
  const known = new Set(candidates.map((c) => c.challengeId));
  const coverage = checkCoverage({ ...bundle, ruleBundleId: 'check' }, draft.slot === 'Q1' ? q1Combos(draft) : [{}]);
  const results = [
    check('FALLBACK', 'Exactly one fallback prompt', fallbacks.length === 1),
    check('COVERAGE', 'Every choice gets exactly 1 Think-again prompt', coverage.ok),
    check('CANDIDATES', 'Every rule points at a known prompt', bundle.candidates.every((c) => known.has(c.challengeId))),
  ];
  if (draft.slot === 'Q1') {
    const a = draft.answerOptions ?? [];
    const e = draft.generatedE ?? [];
    results.push(
      check('STRUCT', '4 statements, 4 cards of the right types', a.length === 4 && e.length === 4),
      check('PAIRS', '16/16 statement × card pairs evaluated', (draft.pairAlignments ?? []).length === 16),
    );
  }
  if (draft.slot === 'Q3') results.push(check('STRUCT', 'Each option has a drawback, each with exactly 1 supported reason', q3Structured(draft.taskBody as Q3Body)));
  if (draft.slot === 'Q4') results.push(check('STRUCT', 'Every blank is in the sentence and has a card that fits, with spare cards', q4Structured(draft.taskBody as Q4Body)));
  if (draft.slot === 'Q5') results.push(check('STRUCT', 'Every sentence has a word list', q5Structured(draft.taskBody as Q5Body)));
  if (carriesMaterial(draft) || removed.length > 0) {
    /** Bad material was already taken out, so this never fails: it records what went. */
    results.push(check('LESSON_MATERIAL', 'Lesson material matches the approved source', true, removed));
  }
  if (evidenceTexts.length > 0) {
    const options = [...(draft.answerOptions ?? []).map((a) => a.text), ...(draft.generatedE ?? []).map((e) => e.text)];
    const added = options.flatMap((text) => detectNewFacts(text, evidenceTexts));
    results.push(check('NEW_FACTS', 'No new facts beyond the approved source', added.length === 0, added));
  }
  return results;
}

/** Stores the report and sets the draft status. An uncertain verdict is never a PASS. */
export async function saveReport(
  db: Firestore,
  lessonId: string,
  saved: SavedDraft,
  draft: DraftFixture,
  deterministic: ReportFixture['deterministic'],
  gates: ReportFixture['gates'],
  candidateSetVersion: number,
  validatorVersion: string,
): Promise<string> {
  const stamped: QualityGate[] = gates.map((gate) => ({
    ...gate,
    validatorVersion,
    checkedHash: saved.bundleHash,
  }));
  const aggregate = aggregateGates(stamped, deterministic);
  const contentManifestHash = canonicalHash({
    schemaVersion: SCHEMA_VERSION,
    questionStem: draft.questionStem,
    answers: draft.answerOptions?.map((a) => [a.answerOptionId, a.text]),
    evidence: draft.generatedE?.map((e) => [e.generatedEId, e.text]),
    taskBody: draft.taskBody,
    messages: draft.challengeCandidates.map((c) => [c.challengeId, c.message]),
    dependencyManifest: draft.dependencyManifest,
    ruleBundleHash: saved.bundleHash,
  });
  const previewHash = canonicalHash({
    contentManifestHash,
    ruleBundleHash: saved.bundleHash,
    aggregate,
    draftVersion: draft.draftVersion,
  });

  const reportId = `rep_${saved.draftId}_${candidateSetVersion}`;
  const lessonRef = db.doc(`lessons/${lessonId}`);
  const batch = db.batch();
  batch.set(lessonRef.collection('validationReports').doc(reportId), {
    taskDraftId: saved.draftId,
    draftVersion: draft.draftVersion,
    deterministic,
    gates: stamped,
    aggregate,
    contentManifestHash,
    ruleBundleHash: saved.bundleHash,
    previewHash,
    candidateSetVersion,
    createdAt: FieldValue.serverTimestamp(),
  });
  const status = aggregate === 'BLOCKED' ? 'BLOCKED' : aggregate;
  batch.update(lessonRef.collection('taskDrafts').doc(saved.draftId), { status, latestValidationReportId: reportId });
  await batch.commit();
  return reportId;
}
