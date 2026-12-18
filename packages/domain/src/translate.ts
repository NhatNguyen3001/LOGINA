import { loadFixture, type DraftFixture, type FixtureName } from './fixtures.js';
import { phraseInLine } from './material.js';

type Locale = 'en' | 'vi';

export interface TextPair {
  from: string;
  to: string;
}

/** Walks two copies of the same content in step. IDs match in both, so only real wording becomes a pair. */
export function textPairs(from: unknown, to: unknown): TextPair[] {
  if (typeof from === 'string' && typeof to === 'string') return from === to ? [] : [{ from, to }];
  if (Array.isArray(from) && Array.isArray(to)) return from.flatMap((item, index) => textPairs(item, to[index]));
  if (from && to && typeof from === 'object' && typeof to === 'object') {
    return Object.keys(from).flatMap((key) => textPairs((from as Record<string, unknown>)[key], (to as Record<string, unknown>)[key]));
  }
  return [];
}

/** Swaps whole strings only, so wording a teacher edited has no pair and stays as written. */
export function applyTexts<T>(value: T, pairs: TextPair[]): T {
  if (pairs.length === 0) return value;
  const lookup = new Map(pairs.map(({ from, to }) => [from, to]));
  const walk = (item: unknown): unknown => {
    if (typeof item === 'string') return lookup.get(item) ?? item;
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([key, field]) => [key, walk(field)]));
    return item;
  };
  return walk(value) as T;
}

const SERVER_ONLY = ['acceptedOrders', 'supportedReasons', 'slotFits', 'keywordPartitions'];

function bodyStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(bodyStrings);
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, field]) => (SERVER_ONLY.includes(key) || /id$/i.test(key) ? [] : bodyStrings(field)));
  }
  return [];
}

/** Everything a student reads in a task, once each. Scoring data and IDs stay out. */
export function studentTexts(draft: DraftFixture): string[] {
  return [
    ...new Set([
      draft.questionStem,
      ...(draft.answerOptions ?? []).map((option) => option.text),
      ...(draft.generatedE ?? []).map((card) => card.text),
      ...bodyStrings(draft.taskBody),
      ...draft.challengeCandidates.map((candidate) => candidate.message),
      ...draft.feedback.flatMap((item) => [item.text, item.relationLabel]),
    ]),
  ];
}

const SAMPLE_DRAFTS: FixtureName[] = ['q1-v3', 'q1-v4', 'q2', 'q3', 'q4-v3', 'q4-v4', 'q5'];
const SAMPLE_TITLE = { en: 'Lesson 8: Labor and employment', vi: 'Bài 8: Lao động và việc làm' };
const cached = new Map<string, TextPair[]>();

/** The sample lesson is written in both languages, so its pairs come from its two sets of fixtures. */
export function sampleTexts(from: Locale, to: Locale): TextPair[] {
  const key = `${from}>${to}`;
  const known = cached.get(key);
  if (known) return known;
  const pairs = [
    ...textPairs(SAMPLE_TITLE[from], SAMPLE_TITLE[to]),
    ...SAMPLE_DRAFTS.flatMap((name) => textPairs(loadFixture(name, from), loadFixture(name, to))),
  ];
  cached.set(key, pairs);
  return pairs;
}

/**
 * A Q2 key phrase marks words inside its lesson line. When the translated phrase is not inside the translated
 * line it would mark nothing, so its pair is dropped from that language's texts and the line shows unmarked.
 */
export function dropLostPhrases(body: unknown, pairs: TextPair[]): TextPair[] {
  const cards = (body as { cards?: unknown } | undefined)?.cards;
  if (!Array.isArray(cards)) return pairs;
  const lookup = new Map(pairs.map(({ from, to }) => [from, to]));
  const lost = new Set<string>();
  for (const card of cards as { sourceLine?: unknown; keyPhrase?: unknown }[]) {
    if (typeof card?.sourceLine !== 'string' || typeof card.keyPhrase !== 'string' || !lookup.has(card.keyPhrase)) continue;
    if (!phraseInLine(lookup.get(card.sourceLine) ?? card.sourceLine, lookup.get(card.keyPhrase)!)) lost.add(card.keyPhrase);
  }
  return pairs.filter((pair) => !lost.has(pair.from));
}

/** The sample lesson's Q5 word lists in one language, so a student reading that language is graded in it. */
export function sampleKeywords(locale: Locale): Record<string, string[]> {
  return ((loadFixture('q5', locale) as DraftFixture).taskBody?.keywordPartitions ?? {}) as Record<string, string[]>;
}
