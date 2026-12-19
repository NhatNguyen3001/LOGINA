import type { Slot, TeacherTaskPreviewDTO, TeacherTaskSummaryDTO } from '@logina/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ErrorNote } from '@/components/logina/ErrorNote';
import { Fold } from '@/components/logina/Fold';
import { StatusTag } from '@/components/logina/StatusTag';
import { Tick } from '@/components/logina/Tick';
import { buttonVariants } from '@/components/ui/button';
import { cardVariants } from '@/components/ui/card';
import { getChallenges, newKey, sendDisposition } from '@/lib/api';
import { optionLetter, plainTeacherText, promptName } from '@/lib/prompt-name';
import { qk } from '@/lib/query';
import { cn } from '@/lib/utils';
import { toFix, toLookAt, type ApprovalTask, type Finding, type Problem, type RowState } from './row-state';
import { useApproveTasks } from './use-approve';

const GATE_KIND = { PASS: 'pass', REVIEW_REQUIRED: 'review', BLOCKER: 'block' } as const;

type Preview = TeacherTaskPreviewDTO | TeacherTaskSummaryDTO;

/** Every check LOGINA ran on the task, for a teacher who wants to see them. */
function AllChecks({ preview }: { preview: Preview }) {
  const { t } = useTranslation();
  const all = 'structureChecks' in preview ? preview.structureChecks : [];
  /** A saved report can list the same check twice; it shows once, and a failure wins. */
  const structure = [...new Map([...all].sort((a, b) => Number(a.status !== 'PASS') - Number(b.status !== 'PASS')).map((check) => [check.label, check])).values()];
  return (
    <>
      {structure.length > 0 ? (
        <ul className="check-list">
          {structure.map((check) => (
            <li key={check.label} className="row">
              <span className={check.status === 'PASS' ? 'ok' : 'no'}>{check.status === 'PASS' ? '✓' : '✕'}</span>
              <span className="s13">{check.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="check-list">
        {preview.gates.map((gate) => (
          <li key={gate.gateId} className="check-row">
            <div className="row">
              <span className="s13 b">{t(`teacher.gateName.${gate.gateId}`)}</span>
              <span className="sp" />
              <StatusTag kind={GATE_KIND[gate.status]}>{t(`teacher.gate.${gate.status}`)}</StatusTag>
            </div>
            <p className="s13 sec">{plainTeacherText(gate.explanationForTeacher, t)}</p>
          </li>
        ))}
      </ul>
    </>
  );
}

interface TaskSideProps {
  lessonId: string;
  slot: Slot;
  preview: Preview;
  task: ApprovalTask | undefined;
  state: RowState | null;
  uploaded: boolean;
  /** A text box is open, so what is on screen is not yet what would be kept or approved. */
  editing: boolean;
  retrying: boolean;
  retryError: unknown;
  onRetry: () => void;
  onEditStatement: (optionId: string) => void;
  onEditPrompt: (challengeId: string | null) => void;
  onOpenTranslation: () => void;
  onApproved: () => void;
}

/** What is left before this task can go to students, and the approval itself. */
export function TaskSide({ lessonId, slot, preview, task, state, uploaded, editing, retrying, retryError, onRetry, onEditStatement, onEditPrompt, onOpenTranslation, onApproved }: TaskSideProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const approve = useApproveTasks(lessonId);
  const challenges = useQuery({ queryKey: qk.challenges(lessonId, slot), queryFn: () => getChallenges(lessonId, slot) });
  const keep = useMutation({
    mutationFn: (findings: Finding[]) => Promise.all(findings.map(({ gateId, findingCode }) => sendDisposition(lessonId, slot, { decision: 'TEACHER_ACCEPT_WITH_REASON', gateId, findingCode, reason: t('teacher.task.keptReason'), baseVersion: task!.draftVersion }, newKey()))),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['lesson', lessonId] }),
  });

  const fixes = task && state === 'fix' ? toFix(task, uploaded) : [];
  const looks = task && state === 'look' ? toLookAt(task) : [];
  const ready = state === 'ready' || state === 'kept';

  /** The button that takes the teacher to the words in question, when LOGINA can tell which they are. */
  const editButton = ({ gateId, explanationForTeacher }: Problem) => {
    const button = (label: string, onClick: () => void) => <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} onClick={onClick}>{label}</button>;
    if (gateId === 'TRANSLATION') return button(t('teacher.task.seeTranslation'), onOpenTranslation);
    const statement = 'answers' in preview ? preview.answers.find((answer) => answer.inlineFinding?.gateId === gateId) : undefined;
    if (statement) return button(t('teacher.task.editStatement', { letter: optionLetter(statement.id) }), () => onEditStatement(statement.id));
    if (preview.status !== 'BLOCKED') return null;
    const said = plainTeacherText(explanationForTeacher, t);
    /** A note can name a prompt in either language, so both names count. */
    const prompt = challenges.data?.challenges.find(({ label, isFallback }) => {
      const n = /^TN(\d+)$/.exec(label)?.[1];
      return !isFallback && (said.includes(promptName(label, t)) || (n !== undefined && new RegExp(`(?:Prompt|Gợi ý|Câu|TN)\\s*${n}\\b`).test(explanationForTeacher)));
    });
    if (prompt) return button(t('teacher.t07.editPrompt', { label: promptName(prompt.label, t) }), () => onEditPrompt(prompt.challengeId));
    return gateId === 'QG5' ? button(t('teacher.task.seePrompts'), () => onEditPrompt(null)) : null;
  };

  return (
    <aside className={cn(cardVariants(), 'sticky')} aria-label={t('teacher.task.sideLabel', { slot })}>
      {state === 'failed' ? (
        <>
          <h2 className="s15 b">{t('teacher.t11.failedTitle')}</h2>
          <p className="s13 sec">{t(task ? 'teacher.task.translationFailed' : 'teacher.t11.failed')}</p>
          {task ? (
            <button type="button" className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'self-start')} onClick={onOpenTranslation}>{t('teacher.task.seeTranslation')}</button>
          ) : (
            <button type="button" className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'self-start')} aria-busy={retrying} disabled={retrying} onClick={onRetry}>{t('common.retry')}</button>
          )}
          {retryError ? <ErrorNote error={retryError} /> : null}
        </>
      ) : null}
      {fixes.length > 0 ? <h2 className="s15 b">{t('teacher.tasks.state.fix', { count: fixes.length })}</h2> : null}
      {fixes.map((problem) => (
        <div key={`${problem.gateId}-${problem.explanationForTeacher}`} className="stack gap-2">
          <p className="s13 sec">{plainTeacherText(problem.explanationForTeacher, t)}</p>
          <div className="row">{editButton(problem)}</div>
        </div>
      ))}
      {looks.length > 0 ? <h2 className="s15 b">{t('teacher.tasks.state.look', { count: looks.length })}</h2> : null}
      {looks.map((findings) => (
        <div key={`${findings[0]!.gateId}-${findings[0]!.findingCode}`} className="stack gap-2">
          <p className="s13 sec">{plainTeacherText(findings[0]!.explanationForTeacher, t)}</p>
          <div className="row">
            {editButton(findings[0]!)}
            <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} aria-busy={keep.isPending} disabled={keep.isPending || editing} onClick={() => keep.mutate(findings)}>{t('teacher.task.keep')}</button>
          </div>
        </div>
      ))}
      {keep.isError ? <ErrorNote error={keep.error} /> : null}
      {ready || state === 'approved' ? <p className="s15 b"><Tick />{t(`teacher.task.clear.${state}`)}</p> : null}
      {state === 'working' ? <p className="s15 b">{t('teacher.task.clear.working')}</p> : null}
      {approve.isError ? <ErrorNote error={approve.error} /> : null}
      {state === 'approved' ? (
        <Link to="/t/lessons/$id/tasks" params={{ id: lessonId }} className={buttonVariants({ variant: 'secondary', block: true })}>{t('teacher.task.backToTasks')}</Link>
      ) : (
        <button type="button" className={buttonVariants({ block: true })} aria-busy={approve.isPending} disabled={!ready || !task || editing || approve.isPending} onClick={() => approve.mutate([task!], { onSuccess: onApproved })}>{t('teacher.tasks.approveSlot', { slot })}</button>
      )}
      <p className="hint">{editing ? t('teacher.task.hint.editing') : state === 'approved' ? t('teacher.task.hint.approved') : t(`teacher.task.hint.${ready ? 'ready' : state === 'fix' || state === 'look' || state === 'failed' ? state : 'working'}`, { slot })}</p>
      <Fold look="line" title={t(slot === 'Q1' ? 'teacher.task.moreRules' : 'teacher.task.more')}>
        <AllChecks preview={preview} />
        {slot === 'Q1' ? <Link to="/t/lessons/$id/tasks/$slot/logic" params={{ id: lessonId, slot }} className="lnk self-start">{t('teacher.task.rules')}</Link> : null}
      </Fold>
    </aside>
  );
}
