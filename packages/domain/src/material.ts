import type { LessonTable } from '@logina/contracts';
import { normalizeText } from './normalize.js';

export type ContentLocale = 'en' | 'vi';

/** Which mark groups thousands and which one starts the decimals, in the lesson's own language. */
const SEPARATORS: Record<ContentLocale, { thousands: string; decimal: string }> = {
  en: { thousands: ',', decimal: '.' },
  vi: { thousands: '.', decimal: ',' },
};

/**
 * Reads a figure the way the lesson's language writes it: in English "1,234.5", in Vietnamese "1.234,5"; a
 * trailing "%" and spaces are ignored. Text that does not follow that rule is null (the cell is unreadable),
 * so a figure is never guessed from the other language's marks.
 */
function parseNumber(raw: string | undefined, locale: ContentLocale): number | null {
  if (raw === undefined) return null;
  let s = raw.replace(/\s+/g, '').replace(/%$/, '');
  const negative = s.startsWith('-');
  if (negative) s = s.slice(1);
  const { thousands, decimal } = SEPARATORS[locale];
  const [int = '', frac, extra] = s.split(decimal);
  if (extra !== undefined || (frac !== undefined && !/^\d+$/.test(frac))) return null;
  const grouped = new RegExp('^[1-9]\\d{0,2}(?:\\' + thousands + '\\d{3})+$').test(int);
  if (!grouped && !/^\d+$/.test(int)) return null;
  const n = Number(int.split(thousands).join('') + (frac === undefined ? '' : '.' + frac));
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

/** A column header that names a year, such as "2010" or "Năm 2010". */
const YEAR = /(?<!\d)\d{4}(?!\d)/;
/** The unit a column header gives in brackets, such as "Area (km2)", lower-cased. */
const unitOf = (header: string): string | null => {
  const found = [...header.matchAll(/[([]([^)\]]+)[)\]]/g)].pop()?.[1];
  return found ? normalizeText(found).toLowerCase() : null;
};

/** Bars can only be compared when the columns are one series: all years, or all in the same unit. */
function oneSeries(headers: string[]): boolean {
  if (headers.every((h) => YEAR.test(h))) return true;
  const first = unitOf(headers[0] ?? '');
  return first !== null && headers.every((h) => unitOf(h) === first);
}

/**
 * Lifts a small numeric table out of a lesson data table: the first row is the header, the first column is
 * the row label. Text columns, rows with a gap and a closing "Total" row are dropped. Null when fewer than two
 * columns and two rows are left, when the columns are not one series (years, or one unit), or when a figure
 * is negative (a bar cannot show it).
 */
export function tableMaterial(dataTable: string[][], caption: string, sourceRef: string, locale: ContentLocale): LessonTable | null {
  const header = dataTable[0];
  const body = dataTable.slice(1);
  if (!header || body.length === 0) return null;
  const kept: number[] = [];
  for (let c = 1; c < header.length; c += 1) {
    const parsed = body.filter((row) => parseNumber(row[c], locale) !== null).length;
    if (parsed * 2 > body.length) kept.push(c);
  }
  if (!oneSeries(kept.map((c) => header[c] ?? ''))) return null;
  let rows = body
    .map((row) => ({ label: (row[0] ?? '').trim(), values: kept.map((c) => parseNumber(row[c], locale)) }))
    .filter((row): row is { label: string; values: number[] } => row.values.every((v) => v !== null));
  if (rows.some((row) => row.values.some((v) => v < 0))) return null;
  const last = rows[rows.length - 1];
  if (last && rows.length > 2) {
    const above = rows.slice(0, -1);
    const isTotal = last.values.every((v, i) => Math.abs(v - above.reduce((sum, r) => sum + r.values[i]!, 0)) <= 0.2 + 1e-9);
    if (isTotal) rows = above;
  }
  if (kept.length < 2 || rows.length < 2) return null;
  return { caption, columns: kept.map((c) => header[c] ?? ''), rows: rows.slice(0, 8), sourceRef };
}

type Slot = 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'Q5';
type Body = Record<string, unknown>;

const QUOTES = /["'\u201c\u201d\u2018\u2019\u00ab\u00bb`]/g;
/** Case, runs of spaces, quote marks and punctuation at either end do not count when a line is compared. */
const loose = (s: string): string =>
  normalizeText(s.replace(QUOTES, ''))
    .toLowerCase()
    .replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, '');

/** True when `phrase` sits inside `line`, compared the same loose way. */
export const phraseInLine = (line: string, phrase: string): boolean => {
  const wanted = loose(phrase);
  return wanted !== '' && loose(line).includes(wanted);
};

const isObject = (value: unknown): value is Body => typeof value === 'object' && value !== null && !Array.isArray(value);

function list(value: unknown): Body[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

/** The item without `key`, or with `key` set to `value`. */
function withField(item: Body, key: string, value: unknown): Body {
  const { [key]: _old, ...rest } = item;
  return value === undefined ? rest : { ...rest, [key]: value };
}

/** How many items each optional list may hold, as in the student schemas (task-bodies.ts). */
const COUNTS = { gains: [1, 3], checks: [3, 6], facts: [3, 8] } as const;
type ListName = keyof typeof COUNTS;

const hasExactly = (item: unknown, keys: Record<string, 'string' | 'boolean'>): boolean =>
  isObject(item) && Object.keys(item).length === Object.keys(keys).length && Object.entries(keys).every(([key, type]) => typeof item[key] === type);

const ITEM_FITS: Record<ListName, (item: unknown) => boolean> = {
  gains: (item) => typeof item === 'string',
  checks: (item) => hasExactly(item, { checkId: 'string', text: 'string', inLesson: 'boolean', note: 'string' }),
  facts: (item) => hasExactly(item, { factId: 'string', text: 'string' }),
};

/** The list without wrong items and cut to its limit, or undefined when it is not a list or too short. */
function fitList(name: ListName, value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const [min, max] = COUNTS[name];
  const kept = value.filter(ITEM_FITS[name]).slice(0, max);
  return kept.length >= min ? kept : undefined;
}

const inRange = (name: ListName, value: unknown): boolean => {
  const [min, max] = COUNTS[name];
  return Array.isArray(value) && value.length >= min && value.length <= max;
};

/**
 * Fits the optional lesson material of a model reply to the student schemas before the strict parse, so one
 * item too many or one wrongly shaped item never fails the whole draft: wrong items go, a list is cut to its
 * limit, and a list left too short (or that is not a list) goes. A Q2 card field that is not text goes.
 * Everything else passes through as it is.
 */
export function fitMaterial(slot: Slot, body: unknown): unknown {
  if (!isObject(body)) return body;
  if (slot === 'Q2' && Array.isArray(body.cards)) {
    const fitCard = (card: unknown) =>
      isObject(card) ? ['sourceLine', 'keyPhrase', 'ask'].reduce((c, key) => (c[key] === undefined || typeof c[key] === 'string' ? c : withField(c, key, undefined)), card) : card;
    return { ...body, cards: body.cards.map(fitCard) };
  }
  if (slot === 'Q3' && Array.isArray(body.options)) {
    return { ...body, options: body.options.map((option) => (isObject(option) && option.gains !== undefined ? withField(option, 'gains', fitList('gains', option.gains)) : option)) };
  }
  if (slot === 'Q4' && body.checks !== undefined) return withField(body, 'checks', fitList('checks', body.checks));
  if (slot === 'Q5' && body.facts !== undefined) return withField(body, 'facts', fitList('facts', body.facts));
  return body;
}

/**
 * Takes out the optional lesson material that does not hold up against the approved unit texts. Material is
 * optional, so bad material is removed, never a reason to block a task: a Q2 line not in the units takes its
 * key phrase and question with it, a key phrase not in its line goes alone, a Q4 list that is all one kind
 * goes whole, and a list of the wrong length goes. `removed` names what went, as stable codes. With no unit
 * texts the Q2 lines are not judged.
 */
export function cleanMaterial(slot: Slot, body: unknown, unitTexts: string[]): { body: unknown; removed: string[] } {
  if (!isObject(body)) return { body, removed: [] };
  const removed = new Set<string>();
  const units = unitTexts.filter((text) => typeof text === 'string').map(loose);
  let clean: Body = body;
  if (slot === 'Q2' && Array.isArray(body.cards)) {
    const cleanCard = (card: unknown): unknown => {
      if (!isObject(card) || typeof card.sourceLine !== 'string') return card;
      const line = loose(card.sourceLine);
      if (line === '' || (units.length > 0 && !units.some((u) => u.includes(line)))) {
        removed.add('Q2_LINE_NOT_IN_SOURCE');
        const { sourceLine: _line, keyPhrase: _phrase, ask: _ask, ...rest } = card;
        return rest;
      }
      if (typeof card.keyPhrase === 'string') {
        if (!phraseInLine(card.sourceLine, card.keyPhrase)) {
          removed.add('Q2_PHRASE_NOT_IN_LINE');
          return withField(card, 'keyPhrase', undefined);
        }
      }
      return card;
    };
    clean = { ...body, cards: body.cards.map(cleanCard) };
  } else if (slot === 'Q3' && Array.isArray(body.options)) {
    const cleanOption = (option: unknown): unknown => {
      if (!isObject(option) || option.gains === undefined || inRange('gains', option.gains)) return option;
      removed.add('Q3_GAINS_COUNT');
      return withField(option, 'gains', undefined);
    };
    clean = { ...body, options: body.options.map(cleanOption) };
  } else if (slot === 'Q4' && body.checks !== undefined) {
    const inLesson = list(body.checks).filter((c) => c.inLesson === true).length;
    if (!inRange('checks', body.checks)) removed.add('Q4_CHECKS_COUNT');
    else if (inLesson === 0 || inLesson === (body.checks as unknown[]).length) removed.add('Q4_CHECKS_ONE_SIDED');
    if (removed.size > 0) clean = withField(body, 'checks', undefined);
  } else if (slot === 'Q5' && body.facts !== undefined && !inRange('facts', body.facts)) {
    removed.add('Q5_FACTS_COUNT');
    clean = withField(body, 'facts', undefined);
  }
  return { body: clean, removed: [...removed] };
}

/** Stable problem codes for the optional lesson material of one task body (what `cleanMaterial` would remove); empty when it is fine. */
export function materialProblems(slot: Slot, body: unknown, unitTexts: string[]): string[] {
  return cleanMaterial(slot, body, unitTexts).removed;
}
