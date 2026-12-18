import { readFileSync } from 'node:fs';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { LessonTable } from '@logina/contracts';
import { materialProblems, tableMaterial } from '../src/material.js';

const source = JSON.parse(
  readFileSync(new URL('../fixtures/dia-ly-12-bai-8/en/source.json', import.meta.url), 'utf8'),
) as { units: { text: string; figure?: { dataTable: string[][] } }[] };
const sampleTable = source.units.find((u) => u.figure)!.figure!.dataTable;

describe('tableMaterial', () => {
  it('turns Table 8.1 into numeric columns and rows, dropping the Total row', () => {
    const table = tableMaterial(sampleTable, 'Table 8.1', 'Table 8.1', 'en');
    expect(table).not.toBeNull();
    expect(table!.columns).toEqual(['2010', '2021']);
    expect(table!.rows).toHaveLength(3);
    expect(table!.rows[0]).toEqual({ label: 'Agriculture, forestry and fisheries', values: [49.5, 29.1] });
    expect(table!.caption).toBe('Table 8.1');
    expect(table!.sourceRef).toBe('Table 8.1');
    expectTypeOf(table!).toEqualTypeOf<LessonTable>();
    expect(table!.rows.every((r) => r.values.every((v) => Number.isFinite(v)))).toBe(true);
  });

  it('keeps only the numeric columns when one column is text', () => {
    const t = tableMaterial(
      [
        ['Sector', 'Note', '2010', '2021'],
        ['A', 'big', '1', '2'],
        ['B', 'small', '3', '4'],
      ],
      'c',
      'r',
      'en',
    );
    expect(t!.columns).toEqual(['2010', '2021']);
    expect(t!.rows.map((r) => r.values)).toEqual([[1, 2], [3, 4]]);
  });

  it('reads thousands separators, decimals and percent signs in the lesson language', () => {
    const en = tableMaterial(
      [
        ['x', '2000', '2010', '2020'],
        ['r1', '1,234', '12.5', '49.5%'],
        ['r2', ' 2,000 ', '3.5', '10%'],
      ],
      'c',
      'r',
      'en',
    );
    expect(en!.rows[0]!.values).toEqual([1234, 12.5, 49.5]);
    expect(en!.rows[1]!.values).toEqual([2000, 3.5, 10]);
    const vi = tableMaterial(
      [
        ['x', 'Năm 2000', 'Năm 2010', 'Năm 2020'],
        ['r1', '54.842', '12,5', '49,5%'],
        ['r2', ' 2.000 ', '3,5', '10%'],
      ],
      'c',
      'r',
      'vi',
    );
    expect(vi!.rows[0]!.values).toEqual([54842, 12.5, 49.5]);
    expect(vi!.rows[1]!.values).toEqual([2000, 3.5, 10]);
  });

  it('drops a row with a blank or n/a value in a kept column, and a column that fails everywhere', () => {
    const t = tableMaterial(
      [
        ['x', '2010', '2021', 'bad'],
        ['r1', '1', '2', 'n/a'],
        ['r2', '3', '4', ''],
        ['r3', '5', '6', 'n/a'],
        ['r4', '7', '8', '9'],
      ],
      'c',
      'r',
      'en',
    );
    expect(t!.columns).toEqual(['2010', '2021']);
    expect(t!.rows.map((r) => r.label)).toEqual(['r1', 'r2', 'r3', 'r4']);
    const u = tableMaterial(
      [
        ['x', '2010', '2021'],
        ['r1', '1', '2'],
        ['r2', 'n/a', '4'],
        ['r3', '5', '6'],
      ],
      'c',
      'r',
      'en',
    );
    expect(u!.rows.map((r) => r.label)).toEqual(['r1', 'r3']);
  });

  it('returns null with one numeric column or fewer than two rows', () => {
    expect(
      tableMaterial([['x', '2010', '2021'], ['r1', '1', 'no'], ['r2', '2', 'no']], 'c', 'r', 'en'),
    ).toBeNull();
    expect(tableMaterial([['x', '2010', '2021'], ['r1', '1', '2']], 'c', 'r', 'en')).toBeNull();
    expect(tableMaterial([], 'c', 'r', 'en')).toBeNull();
  });

  it('keeps at most 8 rows', () => {
    const rows = Array.from({ length: 12 }, (_, i) => [`r${i}`, String(i * 3 + 1), String(i * 7 + 2)]);
    const t = tableMaterial([['x', '2010', '2021'], ...rows], 'c', 'r', 'en');
    expect(t!.rows).toHaveLength(8);
  });
});

describe('like with like', () => {
  const rows = [['r1', '10', '20'], ['r2', '30', '40']];
  const columns = (a: string, b: string) => tableMaterial([['x', a, b], ...rows], 'c', 'r', 'en')?.columns ?? null;

  it('draws years, written alone or with words around them', () => {
    expect(columns('2010', '2021')).toEqual(['2010', '2021']);
    expect(columns('Năm 2010', 'Năm 2021')).toEqual(['Năm 2010', 'Năm 2021']);
  });

  it('draws columns that all give the same unit in brackets', () => {
    expect(columns('North (thousand people)', 'South (Thousand  people)')).toEqual(['North (thousand people)', 'South (Thousand  people)']);
    expect(columns('Rice [tonnes]', 'Maize [tonnes]')).toEqual(['Rice [tonnes]', 'Maize [tonnes]']);
  });

  it('draws nothing when the columns are different things', () => {
    expect(columns('Area (km2)', 'Population (thousand)')).toBeNull();
    expect(columns('Area', 'Population')).toBeNull();
    expect(columns('2010', 'Share (%)')).toBeNull();
  });

  it('draws nothing when a figure is negative, since a bar cannot show it', () => {
    expect(tableMaterial([['x', '2010', '2021'], ['r1', '10', '-2'], ['r2', '30', '40']], 'c', 'r', 'en')).toBeNull();
  });
});

const line = 'The share of agriculture has fallen.';
const unit = `Intro. "${line}" More text.`;

const one = (raw: string, locale: 'en' | 'vi' = 'en') => tableMaterial([['x', '2010', '2021'], ['r1', raw, '1'], ['r2', '2', '1']], 'c', 'r', locale)?.rows[0]?.values[0] ?? null;

describe('number parsing', () => {
  it.each([
    ['1,234.5', 1234.5],
    ['1,234', 1234],
    ['12,345,678', 12345678],
    ['12.5', 12.5],
    ['54.842', 54.842],
    ['3', 3],
    [' 49.5 % ', 49.5],
  ])('in English reads %s as %s', (raw, expected) => {
    expect(one(raw, 'en')).toBe(expected);
  });

  it.each([
    ['1.234,5', 1234.5],
    ['1.234', 1234],
    ['54.842', 54842],
    ['1.234.567', 1234567],
    ['12,5', 12.5],
    ['0,500', 0.5],
    [' 49,5 % ', 49.5],
  ])('in Vietnamese reads %s as %s', (raw, expected) => {
    expect(one(raw, 'vi')).toBe(expected);
  });

  it.each(['1.234,5', '12,5', '0,500', '1.234.567', '1,2,3', '1.2.3', '1,23,456', '12.345.67', '1.234,56,7', '--1', '1-', '1e5', '1e999', '', ' ', '1,', ',5', '1.', 'abc', '1,234,5', '1.23,4.5', '9'.repeat(400)])(
    'in English treats %j as not numeric',
    (raw) => {
      expect(one(raw, 'en')).toBeNull();
    },
  );

  it.each(['1,234.5', '49.5', '1.23', '1,2,3', '1.2.3', '12.345.67', '1,', ',5', '1.', 'abc'])('in Vietnamese treats %j as not numeric', (raw) => {
    expect(one(raw, 'vi')).toBeNull();
  });
});

describe('table boundaries', () => {
  it('excludes a column where exactly half the body rows parse', () => {
    const t = tableMaterial([['x', '2000', '2010', '2020'], ['r1', '1', '2', '5'], ['r2', '3', '4', 'n/a'], ['r3', '5', '6', '7'], ['r4', '7', '8', 'n/a']], 'c', 'r', 'en');
    expect(t!.columns).toEqual(['2000', '2010']);
    expect(t!.rows).toHaveLength(4);
  });

  it('drops a last row within 0.2 of the sums and keeps it at 0.3', () => {
    const mk = (total: string) => tableMaterial([['x', '2010', '2021'], ['r1', '10', '20'], ['r2', '30', '40'], ['Total', total, '60']], 'c', 'r', 'en')!.rows.map((r) => r.label);
    expect(mk('40.2')).toEqual(['r1', 'r2']);
    expect(mk('39.8')).toEqual(['r1', 'r2']);
    expect(mk('40.3')).toEqual(['r1', 'r2', 'Total']);
  });

  it('keeps a Total-looking row when fewer than 2 rows sit above it, and when it is not last', () => {
    expect(tableMaterial([['x', '2010', '2021'], ['r1', '10', '20'], ['Total', '10', '20']], 'c', 'r', 'en')!.rows.map((r) => r.label)).toEqual(['r1', 'Total']);
    expect(tableMaterial([['x', '2010', '2021'], ['r1', '10', '20'], ['r2', '30', '40'], ['Total', '40', '60'], ['r4', '5', '6']], 'c', 'r', 'en')!.rows.map((r) => r.label)).toEqual(['r1', 'r2', 'Total', 'r4']);
  });
});

describe('materialProblems', () => {
  it('returns [] for a body with none of the optional fields', () => {
    expect(materialProblems('Q2', { cards: [{ cardId: 'c', text: 't' }], basis: 'b' }, [unit])).toEqual([]);
    expect(materialProblems('Q1', {}, [unit])).toEqual([]);
    expect(materialProblems('Q5', { starters: [] }, [unit])).toEqual([]);
  });

  it('Q2_LINE_NOT_IN_SOURCE fires when the line is not in any unit, tolerating quotes and whitespace', () => {
    const ok = { cards: [{ cardId: 'c', text: 't', sourceLine: '\u201cThe  share of agriculture\nhas fallen.\u201d' }] };
    expect(materialProblems('Q2', ok, [unit])).toEqual([]);
    const bad = { cards: [{ cardId: 'c', text: 't', sourceLine: 'Invented sentence.' }] };
    expect(materialProblems('Q2', bad, [unit])).toEqual(['Q2_LINE_NOT_IN_SOURCE']);
  });

  it('Q2_PHRASE_NOT_IN_LINE fires when the key phrase is not in the line', () => {
    const ok = { cards: [{ cardId: 'c', text: 't', sourceLine: line, keyPhrase: 'agriculture' }] };
    expect(materialProblems('Q2', ok, [unit])).toEqual([]);
    const bad = { cards: [{ cardId: 'c', text: 't', sourceLine: line, keyPhrase: 'services' }] };
    expect(materialProblems('Q2', bad, [unit])).toEqual(['Q2_PHRASE_NOT_IN_LINE']);
  });

  it('empty source line and empty key phrase are problems', () => {
    expect(materialProblems('Q2', { cards: [{ cardId: 'c', text: 't', sourceLine: '' }] }, [unit])).toEqual(['Q2_LINE_NOT_IN_SOURCE']);
    expect(materialProblems('Q2', { cards: [{ cardId: 'c', text: 't', sourceLine: '  \n ' }] }, [unit])).toEqual(['Q2_LINE_NOT_IN_SOURCE']);
    expect(materialProblems('Q2', { cards: [{ cardId: 'c', text: 't', sourceLine: line, keyPhrase: '' }] }, [unit])).toEqual(['Q2_PHRASE_NOT_IN_LINE']);
  });

  it('Q4 checks that is not an array does not throw', () => {
    expect(materialProblems('Q4', { checks: 'nope' }, [unit])).toEqual(['Q4_CHECKS_COUNT']);
  });

  it('Q3_GAINS_COUNT fires on 0 or 4 gains', () => {
    const body = (gains: string[]) => ({ options: [{ optionId: 'o', text: 't', gains }], tradeOffs: [] });
    expect(materialProblems('Q3', body(['a', 'b']), [unit])).toEqual([]);
    expect(materialProblems('Q3', body([]), [unit])).toEqual(['Q3_GAINS_COUNT']);
    expect(materialProblems('Q3', body(['a', 'b', 'c', 'd']), [unit])).toEqual(['Q3_GAINS_COUNT']);
  });

  it('Q4_CHECKS_COUNT and Q4_CHECKS_ONE_SIDED fire', () => {
    const mk = (flags: boolean[]) => ({
      checks: flags.map((inLesson, i) => ({ checkId: `k${i}`, text: 't', inLesson, note: 'n' })),
    });
    expect(materialProblems('Q4', mk([true, false, true]), [unit])).toEqual([]);
    expect(materialProblems('Q4', mk([true, false]), [unit])).toEqual(['Q4_CHECKS_COUNT']);
    expect(materialProblems('Q4', mk([true, false, true, false, true, false, true]), [unit])).toEqual(['Q4_CHECKS_COUNT']);
    expect(materialProblems('Q4', mk([true, true, true]), [unit])).toEqual(['Q4_CHECKS_ONE_SIDED']);
    expect(materialProblems('Q4', mk([false, false, false]), [unit])).toEqual(['Q4_CHECKS_ONE_SIDED']);
  });

  it('Q5_FACTS_COUNT fires on 2 or 9 facts', () => {
    const mk = (n: number) => ({ facts: Array.from({ length: n }, (_, i) => ({ factId: `f${i}`, text: 't' })) });
    expect(materialProblems('Q5', mk(3), [unit])).toEqual([]);
    expect(materialProblems('Q5', mk(8), [unit])).toEqual([]);
    expect(materialProblems('Q5', mk(2), [unit])).toEqual(['Q5_FACTS_COUNT']);
    expect(materialProblems('Q5', mk(9), [unit])).toEqual(['Q5_FACTS_COUNT']);
  });
});
