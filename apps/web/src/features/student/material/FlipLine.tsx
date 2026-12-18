import type { Q2TaskBody } from '@logina/contracts';
import { GripVertical } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

type Card = Q2TaskBody['cards'][number];

/** A card that has its own line from the lesson. */
export const hasLine = (card: Card): card is Card & { sourceLine: string } => Boolean(card.sourceLine);

/** The card row starts a drag on press, so its buttons keep their own presses. */
const keepPress = (event: SyntheticEvent) => event.stopPropagation();

/** The lesson line in quotes, with the words that matter marked. */
export function MarkedLine({ line, keyPhrase }: { line: string; keyPhrase?: string | undefined }) {
  const at = keyPhrase ? line.indexOf(keyPhrase) : -1;
  if (!keyPhrase || at < 0) return <>“{line}”</>;
  return (
    <>
      “{line.slice(0, at)}
      <mark>{keyPhrase}</mark>
      {line.slice(at + keyPhrase.length)}”
    </>
  );
}

function LineText({ card, id }: { card: Card & { sourceLine: string }; id?: string }) {
  const { t } = useTranslation();
  return (
    <span className="fl-text" id={id}>
      <span className="fl-from">{t('student.material.q2.from')}</span>
      <MarkedLine line={card.sourceLine} keyPhrase={card.keyPhrase} />
      {card.ask ? <span className="fl-ask">{card.ask}</span> : null}
    </span>
  );
}

interface FlipFacesProps {
  card: Card & { sourceLine: string };
  turned: boolean;
  read: boolean;
  onTurn: () => void;
  /** The move buttons, shown on both faces so a turned card can still be moved. */
  moves: ReactNode;
}

/**
 * The two faces of a rank card: the card's own words in front, its line from the lesson behind. The hidden face is
 * inert, and turning moves focus to the button on the face that comes up.
 */
export function FlipFaces({ card, turned, read, onTurn, moves }: FlipFacesProps) {
  const { t } = useTranslation();
  const front = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  /** Focus lands on Turn back when the card turns; this makes a screen reader read the line that came up. */
  const lineId = useId();
  /** Compared with the last value, not a first-run flag, so a re-run effect never steals focus on page load. */
  const was = useRef(turned);

  useEffect(() => {
    if (was.current === turned) return;
    was.current = turned;
    (turned ? back : front).current?.focus();
  }, [turned]);

  return (
    <div className="fl-flip-in">
      <div className="fl-face fl-front" inert={turned} aria-hidden={turned || undefined}>
        <GripVertical className="ico grip" aria-hidden="true" />
        <span className="fl-text">{card.text}</span>
        <span className="acts" onMouseDown={keepPress} onTouchStart={keepPress}>
          {read ? <span className="fl-read">{t('student.material.q2.read')}</span> : null}
          <button ref={front} type="button" className="fl-mini" aria-label={t('student.material.q2.seeFor', { card: card.text })} onClick={onTurn}>
            {t('student.material.q2.see')}
          </button>
          {moves}
        </span>
        {/* The folded corner turns the card too; the button beside the text is the keyboard's way. */}
        <button type="button" className="fl-corner" tabIndex={-1} aria-hidden="true" onMouseDown={keepPress} onTouchStart={keepPress} onClick={onTurn} />
      </div>
      <div className="fl-face fl-back" inert={!turned} aria-hidden={!turned || undefined}>
        <GripVertical className="ico grip" aria-hidden="true" />
        <LineText card={card} id={lineId} />
        <span className="acts" onMouseDown={keepPress} onTouchStart={keepPress}>
          <button ref={back} type="button" className="fl-mini" aria-label={t('student.material.q2.backFor', { card: card.text })} aria-describedby={lineId} onClick={onTurn}>
            {t('student.material.q2.back')}
          </button>
          {moves}
        </span>
      </div>
    </div>
  );
}

/** The two numbered steps above a ranking whose cards have lesson lines. */
export function FlipSteps({ allRead, moved }: { allRead: boolean; moved: boolean }) {
  const { t } = useTranslation();
  const steps = [
    { n: 1, done: allRead, title: t('student.material.q2.step1Title'), text: t('student.material.q2.step1') },
    { n: 2, done: moved, title: t('student.material.q2.step2Title'), text: t('student.material.q2.step2') },
  ];
  return (
    <ol className="fl-steps">
      {steps.map(({ n, done, title, text }) => (
        <li key={n} className={cn(done && 'done')}>
          <span className="fl-n" aria-hidden="true">{n}</span>
          <span>
            <b>{title}</b> {text}
            {done ? <span className="vh"> {t('student.material.q2.done')}</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** For "See why": every lesson line, already turned, with no ranking controls. */
export function LessonLines({ body }: { body: Q2TaskBody }) {
  return (
    <ul className="fl-lines">
      {body.cards.filter(hasLine).map((card) => (
        <li key={card.cardId} className="fl-line">
          <span className="fl-card">{card.text}</span>
          <LineText card={card} />
        </li>
      ))}
    </ul>
  );
}
