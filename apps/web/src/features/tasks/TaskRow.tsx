import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AiBusyNote, type AiWait } from '@/components/logina/AiBusyNote';
import { ErrorNote } from '@/components/logina/ErrorNote';
import { TaskName } from '@/components/logina/TaskName';
import { buttonVariants } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { TableCell, TableRow } from '@/components/ui/table';
import { chooseSufficiency, newKey, redraftTask, rerunTask, retryTranslation } from '@/lib/api';
import { plainTeacherText } from '@/lib/prompt-name';
import { toFix, toLookAt, type ApprovalTask, type RowState, type SlotRow } from './row-state';
import { TaskTag } from './task-tag';

/** A stopped check is rechecked, a missing draft is drafted again, and a failed translation is retried. */
const retryFor = (row: SlotRow) => {
  if (row.draftStatus === 'FAILED' || row.draftStatus === 'VALIDATING') return rerunTask;
  return row.draftStatus ? retryTranslation : redraftTask;
};

const CHOICES = ['REFOCUS', 'ADD_SOURCE'] as const;
type Choice = (typeof CHOICES)[number];

interface TaskRowProps {
  lessonId: string;
  lessonVersion: number;
  row: SlotRow;
  task: ApprovalTask | undefined;
  state: RowState;
  running: boolean;
  uploaded: boolean;
  wait: AiWait | undefined;
  approving: boolean;
  busy: boolean;
  onApprove: () => void;
}

export function TaskRow({ lessonId, lessonVersion, row, task, state, running, uploaded, wait, approving, busy, onApprove }: TaskRowProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { slot } = row;
  const [choice, setChoice] = useState<Choice>('REFOCUS');
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['lesson', lessonId] });
  const retry = useMutation({ mutationFn: () => retryFor(row)(lessonId, slot, newKey()), onSuccess: refresh });
  const rewrite = useMutation({ mutationFn: () => chooseSufficiency(lessonId, slot, { choice: 'REFOCUS', baseVersion: lessonVersion }, newKey()), onSuccess: refresh });

  const problems = task && state === 'fix' ? toFix(task, uploaded) : task && state === 'look' ? toLookAt(task).map((group) => group[0]!) : [];
  const open = (label: string, name: string) => <Link to="/t/lessons/$id/tasks/$slot" params={{ id: lessonId, slot }} className={buttonVariants({ variant: 'secondary', size: 'sm' })} aria-label={name}>{label}</Link>;
  const view = open(t('teacher.tasks.view'), t('teacher.tasks.viewSlot', { slot }));

  return (
    <TableRow data-state={state}>
      <TableCell className="b"><TaskName slot={slot} /></TableCell>
      <TableCell>
        <div className="stack gap-2">
          <span><TaskTag state={state} count={Math.max(problems.length, 1)} progress={row.progress} /></span>
          {problems.map((problem) => <p key={`${problem.gateId}-${problem.explanationForTeacher}`} className="s13 sec">{plainTeacherText(problem.explanationForTeacher, t)}</p>)}
          {state === 'ready' && uploaded ? <p className="s13 sec">{t('teacher.tasks.bothLanguages')}</p> : null}
          {state === 'working' && wait ? <AiBusyNote wait={wait} /> : null}
          {state === 'choice' ? (
            <>
              {row.sufficiencyNote ? <p className="s13 sec">{row.sufficiencyNote}</p> : null}
              <RadioGroup value={choice} onValueChange={(value) => setChoice(value as Choice)} aria-label={t('teacher.tasks.choiceFor', { slot })} className="max-w-130">
                {CHOICES.map((value) => (
                  <RadioGroupItem key={value} value={value}>
                    <span className="block b">{t(`teacher.tasks.choice.${value}`)}</span>
                    <span className="small sec">{t(`teacher.tasks.choiceNote.${value}`)}</span>
                  </RadioGroupItem>
                ))}
              </RadioGroup>
            </>
          ) : null}
          {retry.isError ? <ErrorNote error={retry.error} /> : null}
          {rewrite.isError ? <ErrorNote error={rewrite.error} /> : null}
        </div>
      </TableCell>
      <TableCell className="task-acts">
        <div className="row">
          {state === 'choice' && choice === 'REFOCUS' ? (
            <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} aria-busy={rewrite.isPending} disabled={rewrite.isPending || running} onClick={() => rewrite.mutate()}>{t('teacher.tasks.rewrite', { slot })}</button>
          ) : null}
          {state === 'choice' && choice === 'ADD_SOURCE' ? <Link to="/t/lessons/new" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>{t('teacher.tasks.newLesson')}</Link> : null}
          {state === 'failed' && !running ? (
            <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} aria-label={`${t('common.retry')} ${slot}`} aria-busy={retry.isPending} disabled={retry.isPending} onClick={() => retry.mutate()}>{t('common.retry')}</button>
          ) : null}
          {state === 'fix' || state === 'look' ? open(t('teacher.tasks.open', { slot }), t('teacher.tasks.open', { slot })) : null}
          {state === 'ready' || state === 'kept' || state === 'approved' ? view : null}
          {state === 'ready' || state === 'kept' ? (
            <button type="button" className={buttonVariants({ size: 'sm' })} aria-label={t('teacher.tasks.approveSlot', { slot })} aria-busy={approving} disabled={busy} onClick={onApprove}>{t('teacher.tasks.approve')}</button>
          ) : null}
        </div>
      </TableCell>
    </TableRow>
  );
}
