import { Copy, Info, MessageSquare } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useStudyText } from '../i18n';
import { Button } from '@/components/ui/button';

export function CodeCard({ code, compact = false, children }: { code: string; compact?: boolean; children?: ReactNode }) {
  const studyText = useStudyText();
  const [result, setResult] = useState<'copied' | 'copyFailed'>();
  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setResult('copied');
    } catch {
      setResult('copyFailed');
    }
  }
  return (
    <section className="study-card study-code-card">
      <h2>{studyText('study.code.title')}</h2>
      <div className="study-row">
        <code className={compact ? 'study-code study-code-compact' : 'study-code'}>{code}</code>
        {!compact && <Button variant="secondary" onClick={copyCode}><Copy aria-hidden />{studyText('study.common.copy')}</Button>}
      </div>
      {!compact && <p>{children ?? studyText('study.code.hint')}</p>}
      {!compact && <span className="sr-only" role="status">{result && studyText(`study.code.${result}`)}</span>}
      {result === 'copyFailed' && <p aria-hidden>{studyText('study.code.copyFailed')}</p>}
    </section>
  );
}

export function FeedbackPanel({ children, seen = false }: { children: ReactNode; seen?: boolean }) {
  const studyText = useStudyText();
  return (
    <div className="study-feedback">
      <p className="study-inline"><MessageSquare aria-hidden />{studyText(seen ? 'study.debrief.seen' : 'study.task.feedback')}</p>
      <p>{children}</p>
    </div>
  );
}

export function StatusNote({ children, warning = false, announce = false }: { children: ReactNode; warning?: boolean; announce?: boolean }) {
  return (
    <div className="study-note" data-warning={warning} role={announce ? 'status' : undefined}>
      <Info aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export type SaveStatus = 'saving' | 'saved' | 'unsaved';

export function SaveState({ state, confirmedTime }: { state?: SaveStatus; confirmedTime?: string }) {
  const studyText = useStudyText();
  return <span className="study-save" role="status" title={state === 'saved' ? confirmedTime : undefined}>{state && studyText(`study.state.${state}`)}</span>;
}

export function ActionDock({ children, state, hint }: { children: ReactNode; state?: SaveStatus; hint?: string }) {
  return (
    <div className="study-dock">
      <div className="study-dock-note">
        <SaveState state={state} />
        {hint && <p className="study-muted">{hint}</p>}
      </div>
      <div className="study-actions">{children}</div>
    </div>
  );
}
