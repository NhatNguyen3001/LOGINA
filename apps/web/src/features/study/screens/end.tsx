import type { ReactNode } from 'react';
import { useStudyText } from '../i18n';
import { Button } from '@/components/ui/button';
import { CodeCard, FeedbackPanel, StatusNote } from '../layout/components';
import privacy from '../legal/privacy.vi.md?raw';
import type { StudyText } from './entry';

type DebriefItem = {
  id: string;
  number: number;
  question: string;
  feedback?: string;
  explanation?: string;
  answer?: string | readonly { label: string; value: string }[];
};

export function DebriefScreen({ title, body, contact, expired = false, items, withdrawal, onRead, busy }: StudyText & {
  expired?: boolean;
  items: readonly DebriefItem[];
  withdrawal: string;
  onRead?: () => void;
  busy?: boolean;
}) {
  const studyText = useStudyText();
  return (
    <>
      {expired && <StatusNote>{studyText('study.debrief.expired')}</StatusNote>}
      <h1>{title}</h1>
      <p>{body}</p>
      <h2>{studyText('study.debrief.items')}</h2>
      {!items.length && <p>{studyText('study.debrief.noItems')}</p>}
      {items.map(({ id, number, question, feedback, explanation, answer }) => (
        <article className="study-card" key={id}>
          <h3>{studyText('study.common.question', { current: number })}</h3>
          <p>{question}</p>
          {feedback && <FeedbackPanel seen>{feedback}</FeedbackPanel>}
          {explanation && <div><strong>{studyText('study.debrief.explanation')}</strong><p>{explanation}</p></div>}
          {answer !== undefined && <div>
            <strong>{studyText('study.debrief.answer')}</strong>
            {typeof answer === 'string' ? <p>{answer}</p> : (
              <dl className="study-pairs">{answer.map(({ label, value }, index) => <div key={index}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            )}
          </div>}
        </article>
      ))}
      <section className="study-card">
        <h2>{studyText('study.debrief.withdrawal')}</h2>
        <p>{withdrawal}</p>
        {contact && <p>{studyText('study.common.contact', { contact })}</p>}
      </section>
      <div className="study-actions"><Button disabled={busy} onClick={onRead}>{studyText('study.debrief.read')}</Button></div>
    </>
  );
}

export function CompleteScreen(props: { blocked: true; contact?: string } | { blocked?: false; code: string; withdrawal: ReactNode; title?: string; body?: string }) {
  const studyText = useStudyText();
  if (props.blocked) {
    return (
      <section className="study-card study-center">
        <h1>{studyText('study.complete.blocked')}</h1>
        <p>{studyText('study.complete.withdrawn')}</p>
        {props.contact && <p className="study-muted">{studyText('study.common.contact', { contact: props.contact })}</p>}
      </section>
    );
  }
  return (
    <>
      <section className="study-card study-center"><h1>{props.title ?? studyText('study.complete.thanks')}</h1><p>{props.body ?? studyText('study.complete.close')}</p></section>
      <CodeCard code={props.code}>{props.withdrawal}</CodeCard>
    </>
  );
}

export function AboutScreen({ title, body, contact }: Partial<StudyText> = {}) {
  const studyText = useStudyText();
  return (
    <>
      <h1>{title ?? studyText('study.common.about')}</h1>
      {body && <p>{body}</p>}
      {contact && <p className="study-muted">{studyText('study.common.contact', { contact })}</p>}
    </>
  );
}

export function PrivacyScreen() {
  const studyText = useStudyText();
  return (
    <>
      <h1>{studyText('study.common.privacy')}</h1>
      {privacy.trim().split(/\r?\n\r?\n/).map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
    </>
  );
}
