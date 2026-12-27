import { GripVertical, LoaderCircle, X } from 'lucide-react';
import { useId, useRef, useState, type ReactNode } from 'react';
import { useStudyText } from '../i18n';
import { Button } from '@/components/ui/button';
import { Pick } from '@/components/logina/Pick';
import { ActionDock, CodeCard, FeedbackPanel, StatusNote, type SaveStatus } from '../layout/components';
import { ExitDialogScreen } from './system';

export type Choice = { id: string; label: string };

export type DisplayEvidence =
  | { type: 'TEXT'; text: string }
  | { type: 'TABLE'; caption: string; columns: readonly string[]; rows: ReadonlyArray<readonly string[]> }
  | { type: 'IMAGE' | 'CHART'; src: string; alt: string; caption?: string };

export function EvidenceView({ evidence }: { evidence: DisplayEvidence }) {
  const studyText = useStudyText();
  const [failedImage, setFailedImage] = useState<string>();
  if (evidence.type === 'TEXT') return <blockquote className="study-quote">{evidence.text}</blockquote>;
  if (evidence.type === 'TABLE') {
    return (
      <div className="study-table-wrap" tabIndex={0} role="region" aria-label={evidence.caption}>
        <table>
          <caption>{evidence.caption}</caption>
          <thead><tr>{evidence.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
          <tbody>
            {evidence.rows.map((row, index) => (
              <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <figure className="study-card study-evidence">
      {failedImage === evidence.src ? <p data-study-asset-failed>{studyText('study.task.imageFailed') + '. ' + evidence.alt}</p> : (
        <img src={evidence.src} alt={evidence.alt} onError={() => setFailedImage(evidence.src)} />
      )}
      {evidence.caption && <figcaption className="study-muted">{evidence.caption}</figcaption>}
    </figure>
  );
}

export function Choices({ prompt, options, initialChoice, onChange }: {
  prompt: string;
  options: readonly Choice[];
  initialChoice?: string;
  onChange?: (choice: string) => void;
}) {
  const name = useId();
  const [selected, setSelected] = useState(initialChoice);
  return (
    <fieldset>
      <legend>{prompt}</legend>
      <div className="study-stack">
        {options.map(({ id, label }) => (
          <Pick key={id} name={name} value={id} checked={selected === id} onSelect={(value) => { setSelected(value); onChange?.(value); }}>{label}</Pick>
        ))}
      </div>
    </fieldset>
  );
}

function ConfidenceScale({ levels, initialValue, final, onChange }: {
  levels: readonly number[];
  initialValue?: number;
  final?: boolean;
  onChange: (value: number) => void;
}) {
  const studyText = useStudyText();
  const name = useId();
  const [selected, setSelected] = useState(initialValue);
  const confidenceKeys = ['study.confidence.level.1', 'study.confidence.level.2', 'study.confidence.level.3', 'study.confidence.level.4'] as const;
  return (
    <fieldset>
      <legend>{studyText('study.confidence.prompt')}</legend>
      {final && <p className="study-muted">{studyText('study.task.finalConfidence')}</p>}
      <div className="study-confidence" data-many={levels.length > 4}>
        {levels.map((value, index) => {
          let label: string | undefined;
          if (levels.length === 4) label = studyText(confidenceKeys[index]!);
          else if (index === 0) label = studyText('study.confidence.level.1');
          else if (index === levels.length - 1) label = studyText('study.confidence.level.4');
          return (
            <label key={value} className="study-pick">
              <input className="sr-only" type="radio" name={name} checked={selected === value} onChange={() => { setSelected(value); onChange(value); }} />
              <strong>{value}</strong>{label && <span>{label}</span>}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export type TaskProps = {
  prompt: string;
  evidence?: DisplayEvidence;
  additionalEvidence?: readonly DisplayEvidence[];
  levels?: readonly number[];
  initialConfidence?: number;
  save?: SaveStatus;
  feedback?: string;
  onCommit?: () => void;
  onSkip?: () => void;
  skipControl?: ReactNode;
  onConfidence?: (value: number) => void;
  disabled?: boolean;
  /** The answer is being sent. The button keeps keyboard focus, so the caller must ignore a second press. */
  busy?: boolean;
};

function SendButton({ ready, disabled, busy, onClick, children }: { ready: boolean; disabled?: boolean; busy?: boolean; onClick?: () => void; children: ReactNode }) {
  return <Button disabled={!ready || (disabled && !busy)} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={onClick}>{children}</Button>;
}

export function TaskFrame({ kind, prompt, evidence, additionalEvidence, levels = [1, 2, 3, 4], initialConfidence, save, feedback, onCommit, onSkip, skipControl, onConfidence, disabled, busy, answerComplete, children }: TaskProps & {
  kind: 'Q1' | 'Q4' | 'Q5';
  answerComplete: boolean;
  children: ReactNode;
}) {
  const studyText = useStudyText();
  const [confidence, setConfidence] = useState(initialConfidence);
  const final = feedback !== undefined;
  const ready = answerComplete && confidence !== undefined;
  return (
    <>
      <div className="study-question"><p>{studyText(`study.task.${kind}`)}</p><h1>{prompt}</h1></div>
      {evidence && <EvidenceView evidence={evidence} />}
      {additionalEvidence?.map((item, index) => <EvidenceView key={index} evidence={item} />)}
      {final && <><FeedbackPanel>{feedback}</FeedbackPanel><p>{studyText('study.task.reconsider')}</p></>}
      <fieldset className="study-stack" disabled={disabled}>
        {children}
        <ConfidenceScale levels={levels} initialValue={initialConfidence} final={final} onChange={(value) => { setConfidence(value); onConfidence?.(value); }} />
      </fieldset>
      <ActionDock state={save} hint={!ready && !final ? studyText(kind === 'Q4' ? 'study.task.slotHint' : 'study.task.hint') : undefined}>
        {skipControl ?? (final && <Button variant="secondary" onClick={onSkip}>{studyText('study.task.skip')}</Button>)}
        <SendButton ready={ready} disabled={disabled} busy={busy} onClick={onCommit}>{studyText(final ? 'study.task.final' : 'study.task.lock')}</SendButton>
      </ActionDock>
    </>
  );
}

export function Q1Screen({ options, initialChoice, onChoice, ...props }: TaskProps & { options: readonly Choice[]; initialChoice?: string; onChoice?: (choice: string) => void }) {
  const studyText = useStudyText();
  const [answered, setAnswered] = useState(Boolean(initialChoice));
  return (
    <TaskFrame {...props} kind="Q1" answerComplete={answered}>
      <Choices prompt={studyText('study.task.answer')} options={options} initialChoice={initialChoice} onChange={(choice) => { setAnswered(true); onChoice?.(choice); }} />
    </TaskFrame>
  );
}

export function Q4Screen({ slots, cards, picked, ...props }: TaskProps & {
  slots: readonly { id: string; label: string; card?: string }[];
  cards: readonly Choice[];
  picked?: string;
}) {
  const studyText = useStudyText();
  return (
    <TaskFrame {...props} kind="Q4" answerComplete={slots.every(({ card }) => Boolean(card))}>
      <div className="study-q4" data-empty={!cards.length}>
        <ul className="study-stack">
          {slots.map(({ id, label, card }) => (
            <li key={id} className="study-slot">
              <strong>{label}</strong>
              <span className="study-drop" data-filled={Boolean(card)}>
                {card ? <><GripVertical aria-hidden />{card}<X aria-hidden /></> : studyText(picked ? 'study.task.pickSlot' : 'study.task.emptySlot')}
              </span>
            </li>
          ))}
        </ul>
        <div className="study-bank">
          <p>{studyText(cards.length ? 'study.task.bank' : 'study.task.emptyBank')}</p>
          {cards.map(({ id, label }) => <div key={id} className="study-pick" data-picked={id === picked}><GripVertical aria-hidden />{label}</div>)}
        </div>
      </div>
    </TaskFrame>
  );
}

export type Blank = { id: string; label: string; maxChars: number; initialText?: string };

export function Q5Screen({ segments, ...props }: TaskProps & { segments: readonly (string | Blank)[] }) {
  const blanks = segments.filter((segment): segment is Blank => typeof segment !== 'string');
  const [texts, setTexts] = useState(() => Object.fromEntries(blanks.map(({ id, initialText }) => [id, initialText ?? ''])));
  return (
    <TaskFrame {...props} kind="Q5" answerComplete={blanks.every(({ id }) => Boolean(texts[id]?.trim()))}>
      <p className="study-blanks">
        {segments.map((segment, index) => typeof segment === 'string' ? segment : (
          <input key={index} aria-label={segment.label} value={texts[segment.id] ?? ''} maxLength={segment.maxChars} onChange={({ target }) => setTexts({ ...texts, [segment.id]: target.value })} />
        ))}
      </p>
    </TaskFrame>
  );
}

export function PendingScreen({ prompt, answer, failed, canSkip, onRetry, onSkip, skipControl }: {
  prompt: string;
  answer: ReactNode;
  failed?: boolean;
  canSkip?: boolean;
  onRetry?: () => void;
  onSkip?: () => void;
  skipControl?: ReactNode;
}) {
  const studyText = useStudyText();
  return (
    <>
      <div className="study-question"><p>{studyText('study.task.locked')}</p><h1>{prompt}</h1></div>
      <div className="study-card study-locked">{answer}</div>
      {failed ? (
        <StatusNote warning>
          <h2>{studyText('study.task.feedbackFailed')}</h2>
          <p>{studyText('study.task.answerKept')}</p>
          <div className="study-actions">
            <Button variant="secondary" onClick={onRetry}>{studyText('study.common.retry')}</Button>
            {canSkip && (skipControl ?? <Button variant="secondary" onClick={onSkip}>{studyText('study.task.skip')}</Button>)}
          </div>
        </StatusNote>
      ) : <p className="study-pending study-inline" role="status"><LoaderCircle aria-hidden />{studyText('study.task.pending')}</p>}
    </>
  );
}

type ReconsiderationProps =
  | ({ kind: 'Q1' } & Parameters<typeof Q1Screen>[0])
  | ({ kind: 'Q4' } & Parameters<typeof Q4Screen>[0])
  | ({ kind: 'Q5' } & Parameters<typeof Q5Screen>[0]);

export function ReconsiderationScreen(props: ReconsiderationProps & { feedback: string }) {
  if (props.kind === 'Q1') return <Q1Screen {...props} />;
  if (props.kind === 'Q4') return <Q4Screen {...props} />;
  return <Q5Screen {...props} />;
}

export function EvaluationScreen({ number, question, feedback, prompt, options, explanationLimit, initialChoice, initialExplanation = '', save, onSend, onSkip, onIntent, onExplanation, onExplanationBlur, onExplanationComposition, disabled, busy, skipControl }: {
  number: number;
  question: string;
  feedback: string;
  prompt: string;
  options: readonly Choice[];
  explanationLimit?: number;
  initialChoice?: string;
  initialExplanation?: string;
  save?: SaveStatus;
  onSend?: () => void;
  onSkip?: () => void;
  onIntent?: (id: string) => void;
  onExplanation?: (value: string) => void;
  onExplanationBlur?: () => void;
  onExplanationComposition?: (composing: boolean) => void;
  disabled?: boolean;
  busy?: boolean;
  skipControl?: ReactNode;
}) {
  const studyText = useStudyText();
  const [selected, setSelected] = useState(initialChoice);
  const [explanation, setExplanation] = useState(initialExplanation);
  const [composing, setComposing] = useState(false);
  const last = useRef(initialExplanation);
  function updateExplanation(text: string) {
    const next = text.slice(0, explanationLimit);
    setExplanation(next);
    if (next === last.current) return;
    last.current = next;
    onExplanation?.(next);
  }
  return (
    <>
      <section className="study-card">
        <h1>{studyText('study.common.question', { current: number })}</h1>
        <p>{question}</p>
        <FeedbackPanel>{feedback}</FeedbackPanel>
      </section>
      <fieldset className="study-stack" disabled={disabled}>
        <Choices prompt={prompt} options={options} initialChoice={initialChoice} onChange={(id) => { setSelected(id); onIntent?.(id); }} />
        {explanationLimit !== undefined && (
          <label className="study-stack">
            <strong>{studyText('study.evaluation.explanation')}</strong>
            <textarea maxLength={explanationLimit} value={explanation} onCompositionStart={() => {
              setComposing(true);
              onExplanationComposition?.(true);
            }} onCompositionEnd={(event) => {
              setComposing(false);
              updateExplanation(event.currentTarget.value);
              onExplanationComposition?.(false);
            }}
              onChange={({ target }) => composing ? setExplanation(target.value) : updateExplanation(target.value)}
              onBlur={onExplanationBlur} />
            <span className="study-muted">{studyText('study.evaluation.count', { length: explanation.length, max: explanationLimit })}</span>
          </label>
        )}
      </fieldset>
      <ActionDock state={save}>
        {skipControl ?? <Button variant="secondary" onClick={onSkip}>{studyText('study.evaluation.skip')}</Button>}
        <SendButton ready={Boolean(selected)} disabled={disabled} busy={busy} onClick={onSend}>{studyText('study.evaluation.send')}</SendButton>
      </ActionDock>
    </>
  );
}

export function PausedScreen({ code, time, onResume, onExit, disabled }: { code: string; time: string; onResume?: () => void; onExit?: () => void; disabled?: boolean }) {
  const studyText = useStudyText();
  return (
    <>
      <section className="study-card study-center">
        <h1>{studyText('study.paused.title')}</h1>
        <p>{studyText('study.paused.remaining', { time })}</p>
        <p className="study-muted">{studyText('study.paused.hint')}</p>
      </section>
      <CodeCard code={code} compact />
      <div className="study-actions">
        <Button disabled={disabled} onClick={onResume}>{studyText('study.paused.resume')}</Button>
        <ExitDialogScreen disabled={disabled} onExit={onExit} />
      </div>
    </>
  );
}
