import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { studyI18nReady } from '@/features/study/i18n';
import { EvidenceView, Q1Screen } from '@/features/study/screens/task';
import { startingDraft, useDraft, type DraftAck } from '@/features/study/task/use-draft';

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
  const { result } = renderHook(() => useDraft<string>('order', { value: '', seq: 7, savedSeq: 7 }, persist));
  let first!: Promise<void>;
  await act(async () => { result.current.update('A'); first = result.current.flush(); });
  await act(async () => { result.current.update('B'); });
  expect(result.current.status).toBe('unsaved');
  await act(async () => { confirm({ accepted: true, draftSeq: 8 }); await first; });
  expect(result.current.status).toBe('unsaved');
  await act(async () => { await result.current.flush(); });
  expect(result.current.status).toBe('saved');
  expect(persist.mock.calls.map(([value, seq]) => [value, seq])).toEqual([['A', 8], ['B', 9]]);
});

it('F-04.4 a lost reply does not leave the draft unsaved', async () => {
  const persist = vi.fn<(value: string, seq: number) => Promise<DraftAck>>()
    .mockResolvedValueOnce({ accepted: false, draftSeq: 8 })
    .mockResolvedValueOnce({ accepted: true, draftSeq: 9 });
  const { result } = renderHook(() => useDraft<string>('lost-reply', { value: '', seq: 7, savedSeq: 7 }, persist));
  await act(async () => { result.current.update('A'); await result.current.flush(); });
  expect(result.current.status).toBe('saved');
  expect(persist.mock.calls.map(([value, seq]) => [value, seq])).toEqual([['A', 8], ['A', 9]]);
});

it('F-04.4 leaving saves the last edit at once but never over a newer draft', async () => {
  const persist = vi.fn<(value: string, seq: number) => Promise<DraftAck>>().mockResolvedValue({ accepted: false, draftSeq: 12 });
  const { result, unmount } = renderHook(() => useDraft<string>('leaving', { value: '', seq: 7, savedSeq: 7 }, persist));
  await act(async () => { result.current.update('A'); });
  expect(persist).not.toHaveBeenCalled();
  await act(async () => { unmount(); });
  expect(persist.mock.calls.map(([value, seq]) => [value, seq])).toEqual([['A', 8]]);
});

it('F-04.4 a rejected save from a page that was left does not come back under a higher number', async () => {
  let reject!: (ack: DraftAck) => void;
  const persist = vi.fn<(value: string, seq: number) => Promise<DraftAck>>()
    .mockImplementationOnce(() => new Promise((resolve) => { reject = resolve; }))
    .mockResolvedValue({ accepted: true, draftSeq: 13 });
  const { result, unmount } = renderHook(() => useDraft<string>('stalled', { value: '', seq: 7, savedSeq: 7 }, persist));
  await act(async () => { result.current.update('A'); void result.current.flush().catch(() => {}); });
  await act(async () => { unmount(); });
  await act(async () => { reject({ accepted: false, draftSeq: 12 }); });
  expect(persist).toHaveBeenCalledOnce();
});

it('F-04.4 a page opened again starts from the edit that is still on its way to the server', async () => {
  const persist = vi.fn<(value: string, seq: number) => Promise<DraftAck>>().mockImplementation(() => new Promise(() => {}));
  const { result, unmount } = renderHook(() => useDraft<string>('return', { value: '', seq: 7, savedSeq: 7 }, persist));
  await act(async () => { result.current.update('A'); });
  await act(async () => { unmount(); });
  expect(startingDraft('return', 'old', 7)).toEqual({ value: 'A', seq: 8, savedSeq: 7 });
  expect(startingDraft('return', 'newer', 8)).toEqual({ value: 'newer', seq: 8, savedSeq: 8 });
});

it('F-04.4 a question that was read before the last save landed does not bring the old draft back', async () => {
  const persist = vi.fn<(value: string, seq: number) => Promise<DraftAck>>().mockResolvedValue({ accepted: true, draftSeq: 8 });
  const { result, unmount } = renderHook(() => useDraft<string>('crossing', { value: '', seq: 7, savedSeq: 7 }, persist));
  await act(async () => { result.current.update('A'); await result.current.flush(); });
  await act(async () => { unmount(); });
  expect(startingDraft('crossing', 'old', 7)).toMatchObject({ value: 'A', seq: 8 });
  expect(startingDraft('crossing', 'A', 8)).toEqual({ value: 'A', seq: 8, savedSeq: 8 });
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
