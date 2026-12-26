import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { studyI18nReady } from '@/features/study/i18n';
import { Q4Editor } from '@/features/study/task/Q4Editor';

it('F-05.3 places the same card by pointer and keyboard', async () => {
  await studyI18nReady;
  const onEdit = vi.fn();
  render(<Q4Editor slots={[{ id: 'one', text: 'Ô 1' }]} cards={[{ id: 'a', text: 'Thẻ A' }]} placements={{ one: null }} onEdit={onEdit} />);
  const card = screen.getByRole('button', { name: 'Thẻ A' });
  fireEvent.click(card);
  fireEvent.click(screen.getByRole('button', { name: 'Ô 1' }));
  fireEvent.click(card);
  fireEvent.keyDown(card, { key: 'ArrowDown' });
  const target = screen.getByRole('button', { name: 'Ô 1' });
  expect(target).toHaveFocus();
  fireEvent.click(target);
  expect(onEdit.mock.calls[0]).toEqual(onEdit.mock.calls[1]);
});
