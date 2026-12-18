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

const QUOTES = /["'\u201c\u201d\u2018\u2019\u00ab\u00bb`]/g;
const squash = (s: string): string => normalizeText(s.replace(QUOTES, ''));

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null) : [];
}

/** Stable problem codes for the optional lesson material of one task body; empty when it is fine. */
export function materialProblems(slot: Slot, body: unknown, unitTexts: string[]): string[] {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const problems = new Set<string>();
  const units = unitTexts.map(squash);
  if (slot === 'Q2') {
    for (const card of list(b.cards)) {
      if (typeof card.sourceLine !== 'string') continue;
      const line = squash(card.sourceLine);
      if (line === '' || !units.some((u) => u.includes(line))) problems.add('Q2_LINE_NOT_IN_SOURCE');
      if (typeof card.keyPhrase === 'string') {
        const phrase = squash(card.keyPhrase);
        if (phrase === '' || !line.includes(phrase)) problems.add('Q2_PHRASE_NOT_IN_LINE');
      }
    }
  } else if (slot === 'Q3') {
    for (const option of list(b.options)) {
      if (option.gains === undefined) continue;
      const n = Array.isArray(option.gains) ? option.gains.length : 0;
      if (n < 1 || n > 3) problems.add('Q3_GAINS_COUNT');
    }
  } else if (slot === 'Q4' && b.checks !== undefined) {
    const checks = list(b.checks);
    if (checks.length < 3 || checks.length > 6) problems.add('Q4_CHECKS_COUNT');
    const inLesson = checks.filter((c) => c.inLesson === true).length;
    if (checks.length > 0 && (inLesson === 0 || inLesson === checks.length)) problems.add('Q4_CHECKS_ONE_SIDED');
  } else if (slot === 'Q5' && b.facts !== undefined) {
    const n = list(b.facts).length;
    if (n < 3 || n > 8) problems.add('Q5_FACTS_COUNT');
  }
  return [...problems];
}
