import { ErrorNote } from '@/components/logina/ErrorNote';
import { useUnsavedText } from '@/lib/unsaved';
import { readableSourceRefs } from '@/lib/source-refs';
import type { Slot, TeacherTaskPreviewDTO, TeacherTaskSummaryDTO } from '@logina/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { Pencil } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { asStudentSees, optionLetter, plainTeacherText, promptName, splitLabel } from '@/lib/prompt-name';
import { Fold } from '@/components/logina/Fold';
import { LoadFailed } from '@/components/logina/LoadFailed';
import { LoadingSkeleton } from '@/components/logina/LoadingSkeleton';
import { Note } from '@/components/logina/Note';
import { StatusTag } from '@/components/logina/StatusTag';
import { ApiError, getApproval, getChallenges, getLesson, getPreview, getTasks, newKey, rerunTask, sendEdit, tryCase } from '@/lib/api';
import { useSamplePrefill } from '@/lib/sample-prefill';
import { qk } from '@/lib/query';
import { rowState, toFix, toLookAt } from './row-state';
import { TaskSide } from './TaskSide';
import { TaskTag } from './task-tag';
import { TranslationReview } from './TranslationReview';
import { useRunningJob } from './use-running-job';
import { LessonMaterial, hasLessonMaterial, type LessonBody } from '@/features/student/material/LessonBox';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { cardVariants } from '@/components/ui/card';

const RECHECKING = ['VALIDATING', 'GENERATING', 'STALE'];

function PromptEditor({ lessonId, draftId, draftVersion, challengeId, message, onClose }: { lessonId: string; draftId: string; draftVersion: number; challengeId: string; message: string; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  /** The sample's blocked prompt starts with the scripted fix; typing replaces it. */
  const sampleText = useSamplePrefill(lessonId)?.promptText[challengeId];
  const [typed, setValue] = useState<string | null>(null);
  const value = typed ?? sampleText ?? message;
  useUnsavedText(typed !== null && typed !== message);
  const save = useMutation({
    mutationFn: () => sendEdit(lessonId, { editScope: 'LOGIC', targetType: 'challenge', targetId: draftId, changedRefs: [challengeId], baseVersion: draftVersion, payload: { challengeId, message: value } }, newKey()),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['lesson', lessonId] });
      onClose();
    },
  });
  return (
    <div className="stack">
      <label className="s13 b" htmlFor={`prompt-${challengeId}`}>{t('teacher.t07.editPrompt', { label: promptName(challengeId, t) })}</label>
      <Textarea id={`prompt-${challengeId}`} autoFocus value={value} onChange={(event) => setValue(event.target.value)} />
      {save.isError ? <ErrorNote error={save.error} text={value} /> : null}
      <div className="row">
        <button type="button" className={buttonVariants({ size: 'sm' })} aria-busy={save.isPending} disabled={!value.trim() || value === message || save.isPending} onClick={() => save.mutate()}>{t('teacher.t07.saveRecheck')}</button>
        <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} onClick={onClose}>{t('common.cancel')}</button>
      </div>
    </div>
  );
}

type Example = TeacherTaskPreviewDTO['exampleChallenges'][number];

/** Every question once, the neutral one last. A blocked task can edit them here. */
function PromptList({ lessonId, slot, draftId, draftVersion, status, examples, editing, onEdit }: { lessonId: string; slot: Slot; draftId: string; draftVersion: number; status: string; examples: Example[]; editing: string | null; onEdit: (challengeId: string | null) => void }) {
  const { t } = useTranslation();
  const blocked = status === 'BLOCKED';
  const list = useQuery({ queryKey: qk.challenges(lessonId, slot), queryFn: () => getChallenges(lessonId, slot) });
  const prompts = list.data
    ? [...list.data.challenges].sort((a, b) => Number(a.isFallback) - Number(b.isFallback))
    : examples.map((example) => ({ ...example, challengeId: example.label, isFallback: false }));
  return (
    <ol className="prompt-list">
      {prompts.map((challenge) => (
        <li key={challenge.challengeId} className={challenge.isFallback ? 'fb' : undefined}>
          <div className="row">
            <Badge kind={challenge.isFallback ? 'neutral' : 'info'}>{promptName(challenge.label, t)}</Badge>
            <span className="s13 b grow">{plainTeacherText(challenge.purpose, t)}</span>
            {blocked && !challenge.isFallback ? <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} onClick={() => onEdit(challenge.challengeId)}>{t('teacher.t07.editPrompt', { label: promptName(challenge.label, t) })}</button> : null}
          </div>
          {editing === challenge.challengeId ? (
            <PromptEditor lessonId={lessonId} draftId={draftId} draftVersion={draftVersion} challengeId={challenge.challengeId} message={challenge.message} onClose={() => onEdit(null)} />
          ) : (
            <p className="say">{asStudentSees(challenge.message)}</p>
          )}
          <span className="s13 muted">{plainTeacherText(challenge.whenShown, t)}</span>
        </li>
      ))}
    </ol>
  );
}

const RIGHT = /^(correct|right|đúng)/i;
const WRONG = /^(wrong|incorrect|phương án sai|sai)/i;

/** The AI labels answers in its own words; a teacher reads the same two tags every time. */
function AnswerMeta({ label, anchor, tooEasy }: { label: string; anchor: string; tooEasy: ReactNode }) {
  const { t } = useTranslation();
  const { tag, note } = splitLabel(label);
  const right = RIGHT.test(tag);
  return (
    <div className="meta">
      <Badge kind={right ? 'pass' : 'neutral'}>{right ? t('teacher.task.right') : WRONG.test(tag) ? t('teacher.task.wrong') : tag}</Badge>
      {tooEasy}
      {note ? <span className="s13 sec">{plainTeacherText(note, t)}</span> : null}
      {anchor ? <span className="src">{readableSourceRefs([anchor], t)}</span> : null}
    </div>
  );
}

/** A label and its note, as a tag and plain words. */
function ItemMeta({ label, note, anchor }: { label?: string | undefined; note?: string | undefined; anchor?: string | undefined }) {
  const { t } = useTranslation();
  const { tag, note: rest } = splitLabel(label ?? '');
  const words = [rest, note].filter(Boolean).join(', ');
  if (!tag && !words && !anchor) return null;
  return (
    <div className="meta">
      {tag ? <Badge kind="neutral">{tag}</Badge> : null}
      {words ? <span className="s13 sec">{plainTeacherText(words, t)}</span> : null}
      {anchor ? <span className="src">{readableSourceRefs([anchor], t)}</span> : null}
    </div>
  );
}

function SummaryBody({ preview }: { preview: TeacherTaskSummaryDTO }) {
  const { t } = useTranslation();
  const labels = preview.taskBody.teacherLabels;
  const items: { id: string; text: string }[] =
    preview.slot === 'Q2'
      ? preview.taskBody.cards.map((c) => ({ id: c.cardId, text: c.text }))
      : preview.slot === 'Q3'
        ? [...preview.taskBody.options.map((o) => ({ id: o.optionId, text: o.text })), ...preview.taskBody.tradeOffs.flatMap((x) => [{ id: x.tradeOffId, text: x.text }, ...x.reasons.map((r) => ({ id: r.reasonId, text: r.text }))])]
        : preview.slot === 'Q4'
          ? [{ id: 'F', text: preview.taskBody.frame }, ...preview.taskBody.cards.map((x) => ({ id: x.cardId, text: x.text }))]
          : preview.taskBody.starters.map((x) => ({ id: x.starterId, text: x.text }));
  return (
    <>
      {preview.slot === 'Q5' ? <p className="s15">{preview.taskBody.instructions}</p> : null}
      <ul className="items">
        {items.map(({ id, text }) => (
          <li key={id} className="item">
            <span className="k">{id}</span>
            <div>
              <div className="m">{text}</div>
              <ItemMeta label={labels[id] === 'SUPPORTED' ? t('teacher.t07.supportedReason') : labels[id]} />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The lesson material students get beside the task, read-only. */
function StudentsSee({ slot, body }: { slot: Slot; body: LessonBody }) {
  const { t } = useTranslation();
  if (!hasLessonMaterial(slot, body)) return null;
  return (
    <Fold title={t('teacher.t07.studentsSee')}>
      <LessonMaterial slot={slot} body={body} />
    </Fold>
  );
}

function TryCase({ lessonId, slot, preview }: { lessonId: string; slot: Slot; preview: TeacherTaskPreviewDTO }) {
  const { t } = useTranslation();
  const [answerId, setAnswerId] = useState('');
  const [evidenceId, setEvidenceId] = useState('');
  const run = useMutation({ mutationFn: () => tryCase(lessonId, slot, { answerId, evidenceId }, newKey()) });
  return (
    <>
      <div className="row">
        <span className="small b sec">{t('teacher.t07.statement')}</span>
        {preview.answers.map(({ id }) => (
          <button key={id} type="button" className={`chip ${answerId === id ? 'on' : ''}`} aria-pressed={answerId === id} aria-label={t('teacher.t07.tryStatement', { letter: optionLetter(id) })} onClick={() => setAnswerId(id)}>{optionLetter(id)}</button>
        ))}
      </div>
      <div className="row">
        <span className="small b sec">{t('teacher.t07.card')}</span>
        {preview.evidence.map(({ id }) => (
          <button key={id} type="button" className={`chip ${evidenceId === id ? 'on' : ''}`} aria-pressed={evidenceId === id} aria-label={t('teacher.t07.tryCard', { letter: optionLetter(id) })} onClick={() => setEvidenceId(id)}>{optionLetter(id)}</button>
        ))}
        <span className="sp" />
        <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} aria-busy={run.isPending} disabled={!answerId || !evidenceId || run.isPending} onClick={() => run.mutate()}>{t('teacher.t07.tryRun')}</button>
      </div>
      {run.data ? (
        <div className="well stack">
          <div className="row">
            <span className="s13 sec">{t('teacher.t07.willGet')}</span>
            <Badge kind="info">{promptName(run.data.wouldReceive.label, t)}</Badge>
            <span className="s13 b">{run.data.wouldReceive.purpose}</span>
          </div>
          <p className="s15 m">{asStudentSees(run.data.wouldReceive.message)}</p>
        </div>
      ) : null}
      <p className="small muted">{t('teacher.t07.tryNote')}</p>
    </>
  );
}

function QuickEdit({ lessonId, preview, optionId, text, onClose }: { lessonId: string; preview: TeacherTaskPreviewDTO; optionId: string; text: string; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  /** The sample's A4 starts with the scripted rewording; typing replaces it. */
  const sampleText = useSamplePrefill(lessonId)?.optionText[optionId];
  const [typed, setValue] = useState<string | null>(null);
  const value = typed ?? sampleText ?? text;
  useUnsavedText(typed !== null && typed !== text);
  const key = useRef(newKey());

  const save = useMutation({
    mutationFn: () => sendEdit(lessonId, { editScope: 'CONTENT', targetType: 'answerOption', targetId: preview.draftId, changedRefs: [optionId], baseVersion: preview.draftVersion, payload: { optionId, text: value } }, key.current),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['lesson', lessonId] });
      onClose();
    },
    onError: () => {
      key.current = newKey();
    },
  });

  const code = save.error instanceof ApiError ? save.error.code : '';
  const refused = code === 'NEEDS_SOURCE_ROUTE';
  const conflict = code === 'VERSION_CONFLICT' || code === 'STALE_VERSION';

  const reload = async () => {
    await queryClient.invalidateQueries({ queryKey: ['lesson', lessonId] });
    onClose();
  };

  return (
    <div className="stack">
      <label className="vh" htmlFor={`edit-${optionId}`}>{t('teacher.t07.quickEdit', { option: optionLetter(optionId) })}</label>
      <Textarea id={`edit-${optionId}`} autoFocus value={value} onChange={(event) => setValue(event.target.value)} />
      {refused ? (
        <div className={cardVariants({ edge: 'red' })}>
          <StatusTag kind="block">{t('teacher.t11.refusedTitle')}</StatusTag>
          <p className="s15">{t('teacher.t11.refused')}</p>
          <div className="row">
            <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} onClick={() => save.reset()}>{t('teacher.t11.keepWording')}</button>
            <Link to="/t/lessons/$id/check" params={{ id: lessonId }} className={buttonVariants({ variant: 'secondary', size: 'sm' })}>{t('teacher.t11.seeMaterial')}</Link>
            <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} onClick={onClose}>{t('teacher.t11.revert')}</button>
          </div>
        </div>
      ) : null}
      {conflict ? (
        <div className={cardVariants({ edge: 'orange' })}>
          <StatusTag kind="review">{t('teacher.t11.conflictTitle')}</StatusTag>
          <p className="s15">{t('teacher.t11.conflict')}</p>
          <div className="row">
            <button type="button" className={buttonVariants({ size: 'sm' })} onClick={() => void reload()}>{t('teacher.t11.openNew')}</button>
            <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} onClick={() => void navigator.clipboard.writeText(value)}>{t('teacher.t11.copy')}</button>
          </div>
        </div>
      ) : null}
      {save.isError && !refused && !conflict && code !== 'RATE_LIMITED' ? <ErrorNote error={save.error} text={value} /> : null}
      <div className="row">
        <button type="button" className={buttonVariants({ size: 'sm' })} aria-busy={save.isPending} disabled={!value.trim() || value === text || save.isPending} onClick={() => save.mutate()}>{t('teacher.t07.saveRecheck')}</button>
        <button type="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} onClick={onClose}>{t('common.cancel')}</button>
      </div>
    </div>
  );
}

function Statements({ lessonId, preview, editing, onEdit }: { lessonId: string; preview: TeacherTaskPreviewDTO; editing: string | null; onEdit: (optionId: string | null) => void }) {
  const { t } = useTranslation();
  const locked = RECHECKING.includes(preview.status);
  return (
    <>
      <h2 className="s15 b">{t('teacher.t07.statements', { count: preview.answers.length })}</h2>
      <ul className="items">
        {preview.answers.map((answer) => (
          <li key={answer.id} className={`item ${answer.inlineFinding ? 'warn' : ''} ${editing === answer.id ? 'edited' : ''}`}>
            <span className="k">{optionLetter(answer.id)}</span>
            <div>
              {editing === answer.id ? (
                <QuickEdit lessonId={lessonId} preview={preview} optionId={answer.id} text={answer.text} onClose={() => onEdit(null)} />
              ) : (
                <div className="m">{answer.text}</div>
              )}
              <AnswerMeta label={answer.teacherLabel} anchor={answer.sourceAnchor} tooEasy={answer.inlineFinding ? <StatusTag kind="review">{t('teacher.task.lookHere')}</StatusTag> : null} />
            </div>
            <div className="acts">
              <button type="button" className={buttonVariants({ variant: 'secondary', size: 'icon' })} aria-label={t('teacher.t07.quickEdit', { option: optionLetter(answer.id) })} disabled={locked} onClick={() => onEdit(answer.id)}>
                <Pencil className="ico" aria-hidden="true" />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function EvidenceCards({ cards }: { cards: TeacherTaskPreviewDTO['evidence'] }) {
  const { t } = useTranslation();
  return (
    <Fold title={t('teacher.t07.cards', { count: cards.length })} hint={cards.map((card) => splitLabel(card.teacherLabel).tag).join(', ')}>
      <ul className="items">
        {cards.map((card) => (
          <li key={card.id} className="item">
            <span className="k">{optionLetter(card.id)}</span>
            <div>
              <div className="m">{card.text}</div>
              <ItemMeta label={card.teacherLabel} note={card.relationNote} anchor={card.sourceAnchor} />
            </div>
          </li>
        ))}
      </ul>
    </Fold>
  );
}

export function PreviewPage() {
  const { slot } = useParams({ strict: false }) as { slot: Slot };
  /** Each task starts fresh: no fold or text box stays open from the one before. */
  return <TaskView key={slot} />;
}

function TaskView() {
  const { t } = useTranslation();
  const { id, slot } = useParams({ strict: false }) as { id: string; slot: Slot };
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const [editingPrompt, setEditingPrompt] = useState<string | null>(null);
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [translationOpen, setTranslationOpen] = useState<boolean | null>(null);
  const lesson = useQuery({ queryKey: qk.lesson(id), queryFn: () => getLesson(id) });
  const tasks = useQuery({ queryKey: qk.tasks(id), queryFn: () => getTasks(id) });
  const preview = useQuery({ queryKey: qk.preview(id, slot), queryFn: () => getPreview(id, slot) });
  const approval = useQuery({
    queryKey: qk.approval(id),
    queryFn: () => getApproval(id),
    /** A translation being retried or rechecked finishes on the server, with no job on the lesson to follow. */
    refetchInterval: (query) => (query.state.data?.tasks.some((item) => item.slot === slot && item.translation?.status === 'WORKING' && !item.translation.stuck) ? 3000 : false),
  });
  const { running } = useRunningJob(id, lesson.data?.activeJobId);
  const challenges = useQuery({ queryKey: qk.challenges(id, slot), queryFn: () => getChallenges(id, slot) });

  const rerun = useMutation({
    mutationFn: () => rerunTask(id, slot, newKey()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['lesson', id] }),
  });

  const data = preview.data;
  const uploaded = lesson.data?.aiMode === 'LIVE';
  const row = tasks.data?.slots.find((item) => item.slot === slot);
  /** The approval list names the version it was read for, so a newer draft never borrows an older check. */
  const task = approval.data?.tasks.find((item) => item.slot === slot && item.draftVersion === data?.draftVersion);
  const rechecking = data ? RECHECKING.includes(data.status) && running : false;
  const state = row && data ? (RECHECKING.includes(data.status) && row.progress !== 'FAILED' ? 'working' : rowState(row, task, { running, uploaded })) : null;
  const count = task && state === 'fix' ? toFix(task, uploaded).length : task && state === 'look' ? toLookAt(task).length : 1;
  const translation = task?.translation;
  const translationNeedsTeacher = Boolean(uploaded && task && translation?.status !== 'READY' && translation?.status !== 'WORKING');

  const editPrompt = (challengeId: string | null) => {
    setPromptsOpen(true);
    setEditingPrompt(challengeId);
  };

  return (
    <>
      <nav className="crumbs">
        <Link to="/t/lessons">{t('common.lessonSets')}</Link>
        <span>/</span>
        <Link to="/t/lessons/$id/tasks" params={{ id }}>{t('common.tasksTitle')}</Link>
        <span>/</span>
        <span>{slot}</span>
      </nav>
      <div className="row">
        <h1 className="h1">{t('teacher.task.title', { slot, name: t(`teacher.taskType.${slot}`) })}</h1>
        {state ? <TaskTag state={state} count={count} progress={row!.progress} /> : null}
      </div>
      {!data ? preview.isError ? <LoadFailed error={preview.error} onRetry={() => void preview.refetch()} /> : <LoadingSkeleton /> : null}
      {rechecking ? (
        <Note kind="info">
          <p className="b">{t('teacher.t09.title')}</p>
          <p>{t('teacher.t09.body')}</p>
        </Note>
      ) : null}
      {data ? (
        <div className="cols">
          <div className="task-main stack">
            <div className={cardVariants({ tone: 'tight' })}>
              <span className="s13 b sec">{t('teacher.task.question')}</span>
              <p className="s15 m">{data.questionStem}</p>
            </div>
            {'answers' in data ? <Statements lessonId={id} preview={data} editing={editing} onEdit={setEditing} /> : <SummaryBody preview={data} />}
            {'answers' in data ? <EvidenceCards cards={data.evidence} /> : null}
            {'answers' in data ? <StudentsSee slot="Q1" body={data.taskBody} /> : <StudentsSee slot={data.slot} body={data.taskBody} />}
            <Fold title={challenges.data ? t('teacher.t07.thinkAgainCount', { count: challenges.data.challenges.length }) : t('teacher.t07.thinkAgain')} hint={t('teacher.t07.oneEach')} open={promptsOpen} onOpenChange={setPromptsOpen}>
              <PromptList key={data.draftVersion} lessonId={id} slot={slot} draftId={data.draftId} draftVersion={data.draftVersion} status={data.status} examples={data.exampleChallenges} editing={editingPrompt} onEdit={editPrompt} />
            </Fold>
            {'answers' in data ? (
              <Fold title={t('teacher.t07.tryCase')} hint={t('teacher.t07.tryHint')}>
                <TryCase lessonId={id} slot={slot} preview={data} />
              </Fold>
            ) : null}
            {uploaded && task ? (
              <Fold title={t('teacher.t12.translation.title', { slot })} open={translationOpen ?? translationNeedsTeacher} onOpenChange={setTranslationOpen}>
                <TranslationReview key={translation?.version ?? 0} lessonId={id} task={task} />
              </Fold>
            ) : null}
          </div>
          <TaskSide
            lessonId={id}
            slot={slot}
            preview={data}
            task={task}
            state={state}
            uploaded={uploaded}
            editing={editing !== null || editingPrompt !== null}
            retrying={rerun.isPending}
            retryError={rerun.error}
            onRetry={() => rerun.mutate()}
            onEditStatement={setEditing}
            onEditPrompt={editPrompt}
            onOpenTranslation={() => setTranslationOpen(true)}
            onApproved={() => void navigate({ to: '/t/lessons/$id/tasks', params: { id } })}
          />
        </div>
      ) : null}
    </>
  );
}
