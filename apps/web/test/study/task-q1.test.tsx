import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { studyI18nReady } from '@/features/study/i18n';
import { EvidenceView, Q1Screen } from '@/features/study/screens/task';
import { useDraft, type DraftAck } from '@/features/study/task/use-draft';

it('F-04.1 renders option identifiers and order exactly as supplied', async () => {
  await studyI18nReady;
  render(<Q1Screen prompt="Câu hỏi" options={[{ id: 'b', label: 'B' }, { id: 'a', label: 'A' }]} />);
  expect(screen.getAllByRole('radio').slice(0, 2).map((radio) => (radio as HTMLInputElement).value)).toEqual(['b', 'a']);
});

it('F-04.4 serializes writes and never marks a newer draft saved on an older acknowledgement', async () => {
  let confirm!: (ack: DraftAck) => void;
  const persist = vi.fn<(value: string, seq: number) => Promise<DraftAck>>()
    .mockImplementationOnce(() => new Promise((resolve) => { confirm = resolve; }))
    .mockResolvedValueOnce({ accepted: true, draftSeq: 9 });
  const { result } = renderHook(() => useDraft<string>('', 7, persist));
  let first!: Promise<void>;
  await act(async () => { result.current.update('A'); first = result.current.flush(); });
  await act(async () => { result.current.update('B'); });
  expect(result.current.status).toBe('unsaved');
  await act(async () => { confirm({ accepted: true, draftSeq: 8 }); await first; });
  expect(result.current.status).toBe('unsaved');
  await act(async () => { await result.current.flush(); });
  expect(result.current.status).toBe('saved');
  expect(persist.mock.calls).toEqual([['A', 8], ['B', 9]]);
});

it('F-04.5 disables editors and commit actions while a transition is pending', async () => {
  await studyI18nReady;
  render(<Q1Screen prompt="Câu hỏi" options={[{ id: 'a', label: 'A' }]} initialChoice="a" initialConfidence={2} disabled />);
  expect(screen.getByRole('radio', { name: 'A' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Chốt câu trả lời' })).toBeDisabled();
});

it('F-04.7 shows alt text and a readable fallback when an image fails', async () => {
  await studyI18nReady;
  render(<EvidenceView evidence={{ type: 'IMAGE', src: '/missing.png', alt: 'Mô tả' }} />);
  fireEvent.error(screen.getByRole('img', { name: 'Mô tả' }));
  expect(screen.getByText(/Không tải được hình.*Mô tả/)).toBeVisible();
});
