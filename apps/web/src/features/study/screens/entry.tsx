import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { useInstructionSteps, useStudyText } from '../i18n';
import { Button } from '@/components/ui/button';
import { CodeCard } from '../layout/components';
import { ExitDialogScreen } from './system';

export type StudyText = { title: string; body: string; contact?: string };

export function LandingScreen({ title, body, contact, minimum, maximum, limit, onContinue }: StudyText & {
  minimum: number;
  maximum: number;
  limit: number;
  onContinue?: (eligible: boolean) => void;
}) {
  const studyText = useStudyText();
  const id = useId();
  const [adult, setAdult] = useState<boolean>();
  const [student, setStudent] = useState<boolean>();
  return (
    <>
      <h1>{title}</h1>
      <p className="study-muted">{studyText('study.landing.duration', { min: minimum, max: maximum, limit })}</p>
      <section className="study-card">
        <p>{body}</p>
        {contact && <p className="study-muted">{studyText('study.common.contact', { contact })}</p>}
      </section>
      <section className="study-card">
        <h2>{studyText('study.landing.eligibility')}</h2>
        <EligibilityQuestion name={id + '-adult'} question={studyText('study.landing.adult')} answer={adult} onAnswer={setAdult} />
        <EligibilityQuestion name={id + '-student'} question={studyText('study.landing.student')} answer={student} onAnswer={setStudent} />
        <p className="study-muted">{studyText('study.landing.notStored')}</p>
        <div className="study-actions"><Button disabled={adult === undefined || student === undefined} onClick={() => onContinue?.(adult === true && student === true)}>{studyText('study.common.continue')}</Button></div>
      </section>
    </>
  );
}

function EligibilityQuestion({ name, question, answer, onAnswer }: { name: string; question: string; answer?: boolean; onAnswer: (value: boolean) => void }) {
  const studyText = useStudyText();
  return (
    <fieldset>
      <legend>{question}</legend>
      <div className="study-two">
        {[true, false].map((value) => (
          <label className="study-pick" key={String(value)}>
            <input type="radio" name={name} checked={answer === value} onChange={() => onAnswer(value)} />
            {studyText(value ? 'study.common.yes' : 'study.common.no')}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function NotEligibleScreen() {
  const studyText = useStudyText();
  return (
    <section className="study-card study-center">
      <h1>{studyText('study.landing.thanks')}</h1>
      <p>{studyText('study.landing.notEligible')}</p>
      <p className="study-muted">{studyText('study.landing.noData')}</p>
      <Link to="/study/about">{studyText('study.common.about')}</Link>
    </section>
  );
}

type Statement = { id: string; text: string; required: boolean };
export type FormScreenProps = StudyText & {
  statements: readonly Statement[];
  initialChecked?: readonly string[];
  busy?: boolean;
  onDecision?: (accepted: boolean, checked: readonly string[]) => void;
};

export function FormAScreen(props: FormScreenProps) {
  return <ConsentForm {...props} final={false} />;
}

export function FormBScreen(props: FormScreenProps) {
  return <ConsentForm {...props} final />;
}

function ConsentForm({ title, body, statements, initialChecked = [], onDecision, final, busy }: FormScreenProps & { final: boolean }) {
  const studyText = useStudyText();
  const [checked, setChecked] = useState(initialChecked);
  const complete = statements.every(({ id, required }) => !required || checked.includes(id));
  return (
    <>
      <h1>{title}</h1>
      <section className="study-card">
        <p>{body}</p>
        <div className="study-stack">
          {statements.map(({ id, text, required }) => (
            <label className="study-check" key={id}>
              <input type="checkbox" disabled={busy} checked={checked.includes(id)} onChange={({ target }) => setChecked(target.checked ? [...checked, id] : checked.filter((value) => value !== id))} />
              <span>{text} {required && <small>{studyText(final ? 'study.common.requiredIfAccept' : 'study.common.required')}</small>}</span>
            </label>
          ))}
        </div>
        {final && <p className="study-muted">{studyText('study.consent.reminder')}</p>}
        <div className={final ? 'study-actions study-actions-equal' : 'study-actions'}>
          <Button variant={final ? 'secondary' : 'primary'} disabled={busy || !complete} onClick={() => onDecision?.(true, checked)}>{studyText(final ? 'study.consent.acceptB' : 'study.consent.accept')}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => onDecision?.(false, checked)}>{studyText(final ? 'study.consent.declineB' : 'study.consent.decline')}</Button>
        </div>
      </section>
    </>
  );
}

export function InstructionsScreen({ code, onStart, onExit, busy }: { code: string; onStart?: () => void; onExit?: () => void; busy?: boolean }) {
  const studyText = useStudyText();
  const [saved, setSaved] = useState(false);
  const steps = useInstructionSteps();
  return (
    <>
      <h1>{studyText('study.instructions.title')}</h1>
      <CodeCard code={code} />
      <section className="study-card">
        <h2>{studyText('study.instructions.how')}</h2>
        <ol>{steps.map((step) => <li key={step}>{step}</li>)}</ol>
        <p>{studyText('study.instructions.time')}</p>
      </section>
      <label className="study-check"><input type="checkbox" disabled={busy} checked={saved} onChange={({ target }) => setSaved(target.checked)} />{studyText('study.instructions.savedCode')}</label>
      <div className="study-actions">
        <Button disabled={busy || !saved} onClick={onStart}>{studyText('study.instructions.start')}</Button>
        <ExitDialogScreen instructions onExit={onExit} disabled={busy} />
      </div>
    </>
  );
}
