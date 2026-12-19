import type { ResolveIssueReq, SourceReviewDTO } from '@logina/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StatusTag } from '@/components/logina/StatusTag';
import { buttonVariants } from '@/components/ui/button';
import { cardVariants } from '@/components/ui/card';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { readableSourceRefs } from '@/lib/source-refs';
import { useUnsavedText } from '@/lib/unsaved';
import { cn } from '@/lib/utils';

export type Issue = SourceReviewDTO['issues'][number];
export type Resolution = ResolveIssueReq extends infer R ? (R extends { baseVersion: number } ? Omit<R, 'baseVersion'> : never) : never;

const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

interface PointCardProps {
  issue: Issue;
  /** What the lesson may still say about a point an older version of LOGINA kept open. */
  bounds: string | undefined;
  pending: boolean;
  readOnly: boolean;
  onResolve: (req: Resolution) => void;
  onPoint: (point: number | null) => void;
}

/** A decided point is one line, so what is left to decide stands out. */
function DecidedPoint({ issue, bounds, pending, readOnly, onResolve, onPoint }: PointCardProps) {
  const { t } = useTranslation();
  const leftOut = issue.state === 'EXCLUDED';
  const text = leftOut ? issue.bubble : issue.resolution?.text || bounds || issue.currentInterpretation;
  return (
    <div id={`point-${issue.id}`} tabIndex={-1} className="point-done" onMouseEnter={() => onPoint(issue.pointNumber)} onMouseLeave={() => onPoint(null)}>
      <span className="pt">{t('teacher.check.point', { n: issue.pointNumber })}</span>
      <p className="s13">
        <b>{t(leftOut ? 'teacher.check.leftOut' : 'teacher.check.decided')}</b> <span className="sec">{sentence(text)}</span>
      </p>
      {readOnly ? null : <button type="button" className="lnk jump" aria-label={t('teacher.check.changePoint', { n: issue.pointNumber })} disabled={pending} onClick={() => onResolve({ action: 'REOPEN' })}>{t('teacher.check.change')}</button>}
    </div>
  );
}

export function PointCard(props: PointCardProps) {
  const { issue, pending, onResolve, onPoint } = props;
  const { t } = useTranslation();
  const { suggestions, currentInterpretation } = issue;
  const [suggestionId, setSuggestionId] = useState(suggestions[0]?.id ?? '');
  const chosen = suggestions.find((s) => s.id === suggestionId)?.text ?? currentInterpretation;
  /** Null until the teacher opens the box; it then starts from the suggestion they had picked. */
  const [text, setText] = useState<string | null>(null);
  const resolved = issue.state !== 'UNRESOLVED';
  useUnsavedText(!resolved && text !== null && text !== chosen);
  if (resolved) return <DecidedPoint {...props} />;

  const must = issue.severity === 'BLOCKER';
  const accept = () => onResolve(suggestions.length > 0 ? { action: 'USE_SUGGESTION', suggestionId } : { action: 'CONFIRM' });

  return (
    <article id={`point-${issue.id}`} data-open-point tabIndex={-1} aria-label={t('teacher.check.point', { n: issue.pointNumber })} className={cn(cardVariants({ edge: must ? 'red' : 'orange' }), 'point-open')} onMouseEnter={() => onPoint(issue.pointNumber)} onMouseLeave={() => onPoint(null)} onFocus={() => onPoint(issue.pointNumber)}>
      <div className="row">
        <span className="pt">{t('teacher.check.point', { n: issue.pointNumber })}</span>
        <StatusTag kind={must ? 'block' : 'review'}>{t(must ? 'teacher.check.must' : 'teacher.check.worth')}</StatusTag>
      </div>
      <p className="s15 m">{issue.bubble}</p>
      {suggestions.length > 0 ? (
        <RadioGroup value={suggestionId} onValueChange={setSuggestionId} aria-label={t('teacher.check.answers')}>
          {suggestions.map((suggestion, index) => (
            <RadioGroupItem key={suggestion.id} value={suggestion.id}>
              <span className="block b">{suggestion.text}</span>
              <span className="small sec">{[index === 0 ? t('teacher.check.suggests') : '', readableSourceRefs([suggestion.sourceRef], t)].filter(Boolean).join(' ')}</span>
            </RadioGroupItem>
          ))}
        </RadioGroup>
      ) : currentInterpretation ? (
        <div className="well">
          <p className="b">{sentence(currentInterpretation)}</p>
          <p className="small sec">{t('teacher.check.suggests')}</p>
        </div>
      ) : null}
      {text === null ? (
        <div className="row">
          {chosen ? <button type="button" className={buttonVariants()} disabled={pending} onClick={accept}>{t('teacher.check.accept')}</button> : null}
          <button type="button" className={buttonVariants({ variant: 'secondary' })} onClick={() => setText(chosen)}>{t('teacher.check.changeIt')}</button>
          <span className="sp" />
          <button type="button" className="lnk red jump" disabled={pending} onClick={() => onResolve({ action: 'EXCLUDE', excludeReason: t('teacher.check.leftOutReason') })}>{t('teacher.check.leaveOut')}</button>
        </div>
      ) : (
        <div className="stack">
          <div className="field">
            <label htmlFor={`own-${issue.id}`}>{t('teacher.check.ownWords')}</label>
            <Textarea id={`own-${issue.id}`} autoFocus value={text} onChange={(event) => setText(event.target.value)} />
          </div>
          <div className="row">
            <button type="button" className={buttonVariants()} disabled={!text.trim() || pending} onClick={() => onResolve({ action: 'EDIT', text: text.trim() })}>{t('teacher.check.save')}</button>
            <button type="button" className={buttonVariants({ variant: 'secondary' })} onClick={() => setText(null)}>{t('common.cancel')}</button>
          </div>
        </div>
      )}
    </article>
  );
}
