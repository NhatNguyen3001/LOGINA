import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '@/locales/en.json';
import vi from '@/locales/vi.json';

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : /\.tsx?$/.test(name) ? [path] : [];
});

const source = walk(resolve(process.cwd(), 'src')).map((path) => readFileSync(path, 'utf8')).join('\n');

const has = (tree: unknown, key: string): boolean => typeof key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], tree) === 'string';

describe('translation keys', () => {
  it('every literal key used in the code exists in both languages', () => {
    const keys = [...new Set([...source.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)].map((match) => match[1]!))];
    expect(keys.length).toBeGreaterThan(200);
    expect(keys.filter((key) => !has(en, key) || !has(vi, key))).toEqual([]);
  });

  it('every key built from a value has all its values', () => {
    const families: Record<string, string[]> = {
      'teacher.tasks.state': ['approved', 'choice', 'failed', 'fix', 'look', 'kept', 'ready'],
      'teacher.tasks.working': ['DRAFTING', 'CHECKING', 'TRANSLATING'],
      'teacher.tasks.choice': ['REFOCUS', 'ADD_SOURCE'],
      'teacher.tasks.choiceNote': ['REFOCUS', 'ADD_SOURCE'],
      'teacher.task.clear': ['ready', 'kept', 'approved', 'working'],
      'teacher.task.hint': ['editing', 'ready', 'fix', 'look', 'failed', 'working', 'approved'],
      'teacher.stepper': ['0', '1', '2'],
      'teacher.stepGate': ['approveMaterial', 'approvedMaterial', 'approveTasks'],
      'teacher.job': ['read', 'claims', 'issues', 'questions', 'sufficiency', 'drafts', 'checks', 'recheck'],
      'teacher.gate': ['PASS', 'REVIEW_REQUIRED', 'BLOCKER'],
      'teacher.gateName': ['QG1', 'QG2', 'QG3', 'QG4', 'QG5', 'QG6', 'TRANSLATION'],
      'teacher.sourceRef': ['para', 'table', 'figure'],
      'teacher.check.factStatus': ['CONTEXT_ONLY', 'INSUFFICIENT'],
      'lessons.stage': ['CREATE', 'CLARIFY', 'SOURCE_REVIEW', 'GENERATE_PREVIEW', 'APPROVE_ASSIGN', 'ASSIGNED'],
      'student.status': ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETE'],
      'teacher.taskType': ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'],
      'student.progress': ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'],
      'student.need': ['statement', 'card', 'decide', 'tradeOff', 'whyCost', 'blanks', 'starters'],
      'student.save': ['saving', 'failed'],
      'entry.how': ['add', 'draft', 'approve', 'think'],
      'titles': ['teacher', 'student', 'trace', 'results'],
      'demo.tour': ['buttonTitle', 'buttonBody', 'jumpTitle', 'jumpBody', 'tryTitle', 'tryBody', 'resetTitle', 'resetBody'],
      'demo.step': ['S1', 'T7', 'T12', 'T14'],
      'teacher.t14.tab': ['overview', 'mistakes', 'prompts'],
      'teacher.t14.tipLine': ['RIGHT_RIGHT', 'WRONG_RIGHT', 'RIGHT_WRONG', 'WRONG_WRONG'],
    };
    const missing = Object.entries(families).flatMap(([family, values]) => values.map((value) => `${family}.${value}`)).filter((key) => !has(en, key) || !has(vi, key));
    expect(missing).toEqual([]);
  });

  it('every job failure code has a message', () => {
    for (const code of ['TOO_MANY_PAGES', 'UNREADABLE', 'UNSUPPORTED_LANGUAGE', 'TOO_LITTLE_CONTENT']) expect(has(en, `errors.${code}`)).toBe(true);
  });
});
