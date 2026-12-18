import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OutcomeLabel } from '@/components/logina/OutcomeLabel';
import { OUTCOMES, outcomeClass, outcomeLabelKey, reasonText } from '@/lib/outcome';
import en from '@/locales/en.json';
import vi from '@/locales/vi.json';
import { renderWithI18n } from './utils';

const WORDS = {
  RIGHT_RIGHT: 'Was right and stayed right',
  WRONG_RIGHT: 'Was wrong, then got it right',
  RIGHT_WRONG: 'Was right, then got it wrong',
  WRONG_WRONG: 'Was wrong and stayed wrong',
} as const;

const has = (tree: unknown, key: string): boolean => typeof key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], tree) === 'string';

const WHY = ['q1.full', 'q1.partial', 'q1.contradicts', 'q1.irrelevant', 'q1.wrongStatement', 'q2.ok', 'q2.order', 'q3.ok', 'q3.reason', 'q4.ok', 'q4.misfit', 'q5.ok', 'q5.open'];

describe('outcome helpers', () => {
  it('lists the four outcomes with a class each', () => {
    expect(OUTCOMES).toEqual(['RIGHT_RIGHT', 'WRONG_RIGHT', 'RIGHT_WRONG', 'WRONG_WRONG']);
    expect(OUTCOMES.map((o) => outcomeClass[o])).toEqual(['o-rr', 'o-wr', 'o-rw', 'o-ww']);
    expect(outcomeLabelKey('WRONG_RIGHT')).toBe('outcome.WRONG_RIGHT');
  });

  for (const outcome of OUTCOMES) {
    it(`OutcomeLabel says ${outcome} in words`, async () => {
      const { container } = await renderWithI18n(<OutcomeLabel outcome={outcome} />, { lang: 'en' });
      expect(screen.getByText(WORDS[outcome])).toBeInTheDocument();
      expect(container.querySelector(`.outcome.${outcomeClass[outcome]}`)).not.toBeNull();
    });
  }

  it('turns a verdict into its plain sentence', async () => {
    await renderWithI18n(<span />, { lang: 'en' });
    const { default: i18n } = await import('i18next');
    expect(reasonText(i18n.t, { right: false, reasonKey: 'q1.partial' })).toBe('The evidence only backs up part of the statement.');
  });

  it('has every key in both languages', () => {
    const keys = [...OUTCOMES.map(outcomeLabelKey), ...WHY.map((k) => `why.${k}`), 'flag.CONFIDENT_NEEDS_HELP', 'flag.UNSURE_DOING_WELL'];
    expect(keys.filter((key) => !has(en, key) || !has(vi, key))).toEqual([]);
  });
});
