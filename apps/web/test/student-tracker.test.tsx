import type { Slot } from '@logina/contracts';
import { describe, expect, it } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';
import { StudentTracker, type TrackerSlot } from '@/components/logina/StudentTracker';
import { renderWithI18n } from './utils';

const SLOTS: Slot[] = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'];
const slots = (states: TrackerSlot['state'][]): TrackerSlot[] => SLOTS.map((slot, index) => ({ slot, state: states[index]! }));
const second = slots(['done', 'on', 'todo', 'todo', 'todo']);

const dots = (root: HTMLElement) => [...root.querySelectorAll('.sb-dots i')].map((dot) => dot.className);

describe('StudentTracker', () => {
  it('shows five stations with one current', async () => {
    const { container } = await renderWithI18n(<StudentTracker slots={second} phase="CONFIDENCE_1" />);
    expect(container.querySelectorAll('li')).toHaveLength(5);
    const current = container.querySelectorAll('li[aria-current="step"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent('Rank cards');
    expect(current[0]!.querySelector('.stepname')).toHaveTextContent('Lock it in');
    expect(dots(container)).toEqual(['done', 'now', '']);
  });

  it('a finished station says done, a later one only its name', async () => {
    const { container } = await renderWithI18n(<StudentTracker slots={second} phase="REASON" />);
    const items = container.querySelectorAll('li');
    expect(items[0]).toHaveTextContent('Statement, Done');
    expect(items[2]).toHaveTextContent('Trade-off');
    expect(items[2]).not.toHaveTextContent('Done');
  });

  it('the screen reader hears the step', async () => {
    const { container } = await renderWithI18n(<StudentTracker slots={second} phase="CONFIDENCE_1" />);
    expect(container.querySelector('li[aria-current="step"] .vh')).toHaveTextContent('step 2 of 3: Lock it in');
  });

  it('a task opened out of order leaves the skipped one as to come', async () => {
    const { container } = await renderWithI18n(<StudentTracker slots={slots(['done', 'todo', 'on', 'todo', 'todo'])} phase="REASON" />);
    expect([...container.querySelectorAll('li')].map((item) => item.className)).toEqual(['done', '', 'on', '', '']);
  });

  it('without a phase there are no dots and no step name', async () => {
    const { container } = await renderWithI18n(<StudentTracker slots={second} />);
    expect(container.querySelector('.sb-dots')).toBeNull();
    expect(container.querySelector('.stepname')).toBeNull();
  });

  it('a submitted task shows all three steps done', async () => {
    const { container } = await renderWithI18n(<StudentTracker slots={second} phase="SUBMITTED" />);
    expect(dots(container)).toEqual(['done', 'done', 'done']);
    expect(container.querySelector('.stepname')).toBeNull();
  });

  it('only a task finished while the page is open gets the pop', async () => {
    const { container, rerender } = await renderWithI18n(<StudentTracker slots={second} phase="REASON" />);
    expect(container.querySelectorAll('.fresh')).toHaveLength(0);
    rerender(<I18nextProvider i18n={i18n}><StudentTracker slots={slots(['done', 'done', 'on', 'todo', 'todo'])} phase="REASON" /></I18nextProvider>);
    expect([...container.querySelectorAll('li')].map((item) => item.className)).toEqual(['done', 'done fresh', 'on', '', '']);
  });

  it('speaks Vietnamese', async () => {
    const { container } = await renderWithI18n(<StudentTracker slots={second} phase="CHALLENGED" />, { lang: 'vi' });
    expect(container.querySelector('li[aria-current="step"]')).toHaveTextContent('Xếp thẻ');
    expect(container.querySelector('.stepname')).toHaveTextContent('Nghĩ thêm');
  });
});
