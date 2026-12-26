import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Q5Editor } from '@/features/study/task/Q5Editor';

it('F-05.4 reports only the completed Vietnamese IME value', () => {
  const update = vi.fn();
  render(<Q5Editor segments={[{ type: 'BLANK', id: 'letter', label: 'Chỗ trống' }]} maxChars={5} initial={{}} onEdit={update} />);
  const blank = screen.getByRole('textbox', { name: 'Chỗ trống' });
  expect(blank).toHaveAttribute('maxlength', '5');
  fireEvent.compositionStart(blank);
  fireEvent.change(blank, { target: { value: 'a' } });
  expect(update).not.toHaveBeenCalled();
  fireEvent.change(blank, { target: { value: 'ấ' } });
  fireEvent.compositionEnd(blank, { data: 'ấ' });
  expect(update).toHaveBeenCalledExactlyOnceWith('letter', 'ấ');
});
