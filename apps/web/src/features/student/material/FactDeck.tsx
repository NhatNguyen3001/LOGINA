import type { Q5TaskBody } from '@logina/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

type Fact = NonNullable<Q5TaskBody['facts']>[number];

/** Short facts from the lesson, one card at a time; the card slides the way the student moves. */
export function FactDeck({ facts }: { facts: Fact[] }) {
  const { t } = useTranslation();
  const [at, setAt] = useState(0);
  const [dir, setDir] = useState<'' | 'fl-next' | 'fl-prev'>('');
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set([0]));
  const fact = facts[at];

  /** Back and Next stay focusable at the ends, so focus is never lost; they just do nothing there. */
  const go = (to: number) => {
    if (to < 0 || to >= facts.length || to === at) return;
    setDir(to > at ? 'fl-next' : 'fl-prev');
    setAt(to);
    setSeen((now) => new Set(now).add(to));
  };

  if (!fact) return null;
  return (
    <div className="fl-deck">
      <div className="fl-stack" aria-live="polite">
        <div key={at} className={cn('fl-fact', dir)}>
          <span className="fl-f-n">{t('student.material.q5.fact', { n: at + 1, total: facts.length })}</span>
          <span className="fl-f-t">{fact.text}</span>
        </div>
      </div>
      {facts.length > 1 ? (
        <div className="fl-deck-nav">
          <button type="button" className="fl-mini" aria-disabled={at === 0} onClick={() => go(at - 1)}>
            {t('student.material.q5.back')}
          </button>
          <div className="fl-dots" role="group" aria-label={t('student.material.q5.dots')}>
            {facts.map(({ factId }, i) => (
              <button key={factId} type="button" className={cn('fl-dot', i === at && 'on', seen.has(i) && 'seen')} aria-label={t('student.material.q5.goTo', { n: i + 1 })} aria-current={i === at ? 'true' : undefined} onClick={() => go(i)}>
                <span />
              </button>
            ))}
          </div>
          <button type="button" className="fl-mini" aria-disabled={at === facts.length - 1} onClick={() => go(at + 1)}>
            {t('student.material.q5.next')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Read-only: every fact in a plain list, with no deck to move through. */
export function FactList({ facts }: { facts: Fact[] }) {
  const { t } = useTranslation();
  return (
    <ul className="fl-lines" aria-label={t('student.material.q5.dots')}>
      {facts.map(({ factId, text }) => (
        <li key={factId} className="fl-line">
          {text}
        </li>
      ))}
    </ul>
  );
}
