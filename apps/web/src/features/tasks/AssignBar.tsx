import type { LessonDTO } from '@logina/contracts';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorNote } from '@/components/logina/ErrorNote';
import { Fold } from '@/components/logina/Fold';
import { buttonVariants } from '@/components/ui/button';
import { cardVariants } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { assignLesson, getClass, getMe, newKey } from '@/lib/api';
import { qk } from '@/lib/query';
import { samplePrefill } from '@/lib/sample-prefill';
import { useUnsavedText } from '@/lib/unsaved';
import { cn } from '@/lib/utils';

/** The last control on the Tasks page. Assigning only sends what is already approved; it approves nothing. */
export function AssignBar({ lesson, allApproved }: { lesson: LessonDTO; allApproved: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [dueAt, setDueAt] = useState('');
  const [typed, setMessage] = useState<string | null>(null);
  const message = typed ?? samplePrefill(lesson)?.messageToStudents ?? '';
  useUnsavedText(Boolean(typed));
  const [chosenClass, setChosenClass] = useState<string | null>(null);
  const classId = chosenClass ?? lesson.primaryClassId;
  const me = useQuery({ queryKey: qk.me(), queryFn: getMe });
  const classes = useQueries({ queries: (me.data?.classIds ?? []).map((id) => ({ queryKey: qk.class(id), queryFn: () => getClass(id) })) }).flatMap((query) => (query.data ? [query.data] : []));
  const key = useRef(newKey());
  /** Set at once on the first click: the pending state comes a moment later, after a second click could land. */
  const sending = useRef(false);

  const assign = useMutation({
    mutationFn: () =>
      assignLesson(lesson.id, { classId, baseVersion: lesson.version, ...(dueAt ? { dueAt: new Date(dueAt).toISOString() } : {}), ...(message.trim() ? { messageToStudents: message } : {}) }, key.current),
    onSuccess: async ({ assignmentId }) => {
      await queryClient.invalidateQueries();
      await navigate({ to: '/t/assignments/$id', params: { id: assignmentId } });
    },
  });

  const send = () => {
    if (sending.current) return;
    sending.current = true;
    assign.mutate(undefined, {
      onSettled: () => {
        sending.current = false;
      },
    });
  };

  return (
    <>
      {allApproved ? (
        <Fold title={t('teacher.assign.extras')} hint={t('teacher.assign.optional')}>
          <div className="field">
            <label htmlFor="due">{t('teacher.assign.due')}</label>
            <Input id="due" type="datetime-local" className="num sm:max-w-72" value={dueAt} onChange={(event) => setDueAt(event.target.value)} />
            <p className="hint">{t('teacher.assign.noTimer')}</p>
          </div>
          <div className="field">
            <label htmlFor="message">{t('teacher.assign.message')}</label>
            <Textarea id="message" value={message} onChange={(event) => setMessage(event.target.value)} />
          </div>
        </Fold>
      ) : null}
      {assign.isError ? <ErrorNote error={assign.error} text={message} /> : null}
      <div className={cn(cardVariants({ tone: 'tight' }), 'dock')}>
        <div className="row">
          {classes.length > 1 ? (
            <>
              <label htmlFor="class" className="b">{t('teacher.assign.class')}</label>
              <Select value={classId} onValueChange={setChosenClass}>
                <SelectTrigger id="class" className="w-auto min-w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {classes.map(({ id, name }) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
                </SelectContent>
              </Select>
            </>
          ) : classes[0] ? <span className="b">{t('teacher.assign.oneClass', { name: classes[0].name })}</span> : null}
          <span className="s13 sec" role="status">{t(allApproved ? 'teacher.assign.ready' : 'teacher.assign.waiting')}</span>
          <span className="sp" />
          <button type="button" className={buttonVariants()} aria-busy={assign.isPending} disabled={!allApproved || assign.isPending} onClick={send}>{t('teacher.assign.send')}</button>
        </div>
      </div>
    </>
  );
}
