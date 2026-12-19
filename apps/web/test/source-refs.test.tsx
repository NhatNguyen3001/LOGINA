import { screen } from '@testing-library/react';
import { useTranslation } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { sourceRefLabels } from '@/lib/source-refs';
import { renderWithI18n } from './utils';

function Labels({ refs }: { refs: string[] }) {
  const { t } = useTranslation();
  return <p>{sourceRefLabels(refs, t).join(' | ')}</p>;
}

describe('places in the source', () => {
  it.each([
    ['AI locators read as pages, and internal IDs are left out', 'en', ['p1-4 · t2-1 · se_c1_0 · Table 8.1'], 'Page 1, paragraph 4 | Page 2, table 1 | Table 8.1'],
    ['Vietnamese notes are spelled out', 'vi', ['Bảng 8.1 · tr. 8 đoạn 2 · tr. 9', 'tr. 8–9'], 'Bảng 8.1 | Trang 8, đoạn 2 | Trang 9 | Trang 8–9'],
    ['a bare page joins the place on it', 'en', ['Table 8.1 · p. 8 para. 2 · p. 9', 'p. 8 · Section 2', 'pp. 8–9', 'p. 9 · paras. 2–3'], 'Table 8.1 | Page 8, paragraph 2 | Page 9 | Page 8, Section 2 | Pages 8–9 | Page 9, paragraphs 2–3'],
  ] as const)('%s', async (_name, lang, refs, words) => {
    await renderWithI18n(<Labels refs={[...refs]} />, { lang });
    expect(screen.getByText(words)).toBeInTheDocument();
  });
});
