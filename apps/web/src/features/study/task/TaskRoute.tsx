import { IdentityNotice } from '../screens/identity';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Answer, type Draft, type Evidence, type ParticipantQuestion, type SessionView } from '@logina/contracts/study';
import { useStudyAction } from '../api/actions';
import { useStudyApi } from '../api/provider';
import { applySession, studySessionKey, useStudySession } from '../api/session';
import { StudyApiError, StudyIdentityLost } from '../api/study-api';
import { useStudyText } from '../i18n';
import { useOnline } from '../lifecycle/countdown';
import { StudyWorkLayout } from '../lifecycle/StudyWorkLayout';
import { EditBursts } from '../events/bursts';
import { readStudyClock } from '../events/clock';
import { useStudyDisplay } from '../events/display';
import { useStudyEvents } from '../events/use-study-events';
import { StudyLayout } from '../layout/StudyLayout';
import { StatusNote } from '../layout/components';
import { ResourceState } from '../screens/entry-routes';
import { Q1Screen, TaskFrame, type DisplayEvidence, type TaskProps } from '../screens/task';
import { SkipDialog, SystemScreen } from '../screens/system';
import { useDraft } from './use-draft';
import { useEditLock } from './use-edit-lock';
import { Q4Editor } from './Q4Editor';
import { Q5Editor } from './Q5Editor';
import { ChallengePending } from './challenge';

function displayEvidence(evidence: Evidence): DisplayEvidence {
  switch (evidence.type) {
    case 'TEXT': return evidence;
    case 'TABLE': return { type: 'TABLE', caption: evidence.caption ?? '', columns: evidence.headers, rows: evidence.rows.map(({ cells }) => cells) };
    case 'IMAGE':
    case 'CHART': return { type: evidence.type, src: evidence.assetUrl, alt: evidence.alt };
  }
}

export function TaskRoute() {
  const api = useStudyApi();
  const queryClient = useQueryClient();
  const { data: session } = useStudySession();
  const editing = useEditLock(session?.sessionId);
  const query = useQuery({
    queryKey: ['study', 'task', session?.sessionId, session?.currentAttemptId, session?.currentPhase, session?.stateVersion],
    enabled: editing.state === 'editing' && Boolean(session?.currentAttemptId),
    retry: false,
    gcTime: 0, // A kept copy holds an old draft, and the next save would overwrite the newer one.
    queryFn: async () => {
      try {
        const result = await api.getTask();
        if (applySession(queryClient, result.session) === 'stale') void queryClient.invalidateQueries({ queryKey: studySessionKey });
        return result;
      } catch (error) {
        if (error instanceof StudyApiError && [401, 409, 410].includes(error.status)) void queryClient.invalidateQueries({ queryKey: studySessionKey });
        throw error;
      }
    },
  });
  if (editing.state === 'other') return <StudyLayout><SystemScreen state="otherTab" onRetry={editing.retry} /></StudyLayout>;
  if (!session || !query.data) return <StudyLayout><ResourceState query={query} /></StudyLayout>;
  const { question } = query.data;
  if (question.attemptId !== session.currentAttemptId || question.phase !== session.currentPhase) return <StudyLayout><SystemScreen state="loading" standalone /></StudyLayout>;
  return <TaskView key={question.attemptId + ':' + question.phase} session={session} question={question} />;
}

function TaskView({ session, question }: { session: SessionView; question: ParticipantQuestion }) {
  const studyText = useStudyText();
  const api = useStudyApi();
  const lock = useStudyAction('lock');
  const submit = useStudyAction('submit');
  const skip = useStudyAction('skip');
  const save = useStudyAction('saveDraft');
  const pause = useStudyAction('pause');
  const exit = useStudyAction('exit');
  const online = useOnline();
  const initial = useRef(question.draft);
  const view = useRef<HTMLDivElement>(null);
  const committing = useRef(false);
  const composing = useRef(new Set<string>());
  const [compositionActive, setCompositionActive] = useState(false);
  const [deliveryBusy, setDeliveryBusy] = useState(question.phase === 'CHALLENGE_PENDING');
  const events = useStudyEvents(session.sessionId);
  const phase = question.phase === 'RECONSIDERATION' ? 'RECONSIDERATION' : 'INITIAL';
  const feedback = question.phase === 'RECONSIDERATION' ? question.challenge?.text : undefined;
  const displayReady = useStudyDisplay(view, question.phase === 'INITIAL_ANSWERING' ? 'TASK_DISPLAYED' : feedback ? 'CHALLENGE_DISPLAYED' : null,
    question.attemptId, question.challenge?.assignmentId, events.emit);
  const bursts = useMemo(() => new EditBursts((blankId, previousValue, value, time) => {
    if (value) void events.emit({ attemptId: question.attemptId, phase, eventType: 'BLANK_UPDATED', payload: { blankId, previousValue, value } }, time);
    else void events.emit({ attemptId: question.attemptId, phase, eventType: 'BLANK_CLEARED', payload: { blankId, previousValue, value: '' } }, time);
  }), [events, question.attemptId, phase]);
  useEffect(() => () => bursts.clear(), [bursts]);
  const drafts = useDraft(initial.current, question.draftSeq, (draft, draftSeq) => {
    if (question.phase === 'CHALLENGE_PENDING') throw new Error('Study draft is read-only');
    return save.run({ attemptId: question.attemptId, phase: question.phase, draftSeq, draft });
  });
  const mutation = useMutation({
    mutationFn: async ({ time, kind }: { time: ReturnType<typeof readStudyClock>; kind: 'answer' | 'skip' | 'pause' | 'exit' }) => {
      const prepared = await events.outbox.prepare(question.attemptId, time);
      try {
        await drafts.flush();
        const sessionReq = { ...prepared, baseVersion: session.stateVersion };
        const req = { ...sessionReq, attemptId: question.attemptId };
        let response;
        if (kind === 'skip') response = await skip.run(req);
        else if (kind === 'pause') response = await pause.run(sessionReq);
        else if (kind === 'exit') response = await exit.run(sessionReq);
        else {
          const draft = drafts.current.current;
          const answer = Answer.parse(draft.answer);
          if (draft.confidence === null) throw new Error('Confidence is required');
          response = await (question.phase === 'INITIAL_ANSWERING' ? lock : submit).run({ ...req, answer, confidence: draft.confidence });
        }
        await events.outbox.finish(prepared.pendingEvents, response.eventAck);
        void events.outbox.flush(api);
        return response;
      } catch (error) {
        await events.outbox.finish(prepared.pendingEvents);
        throw error;
      }
    },
    onSettled: () => { committing.current = false; },
  });

  function change(patch: Partial<Draft>) {
    if (!committing.current) drafts.update({ ...drafts.current.current, ...patch });
  }
  function transition(kind: 'answer' | 'skip' | 'pause' | 'exit') {
    if (committing.current || composing.current.size || deliveryBusy || (kind === 'answer' && !displayReady)) return;
    committing.current = true;
    bursts.flushAll();
    mutation.mutate({ time: readStudyClock(), kind });
  }

  if (mutation.error instanceof StudyIdentityLost) return <StudyLayout><IdentityNotice /></StudyLayout>;
  const props: TaskProps = {
    prompt: question.questionText, additionalEvidence: question.evidence.map(displayEvidence),
    initialConfidence: initial.current.confidence ?? undefined, levels: question.confidenceLevels,
    save: drafts.status, disabled: mutation.isPending || !displayReady, feedback,
    skipControl: <SkipDialog onSkip={() => transition('skip')} disabled={mutation.isPending} />,
    onConfidence: (confidence) => {
      const previousValue = drafts.current.current.confidence;
      if (previousValue === confidence || committing.current) return;
      void events.emit({ attemptId: question.attemptId, phase, eventType: 'CONFIDENCE_SELECTED', payload: { previousValue, value: confidence } });
      change({ confidence });
    },
    onCommit: () => transition('answer'),
  };
  const { interaction } = question;
  const answer = drafts.draft.answer;
  const editable = question.phase === 'INITIAL_ANSWERING' || feedback !== undefined;
  return (
    <StudyWorkLayout session={session} index={question.questionIndex} total={question.totalQuestions} disabled={mutation.isPending || deliveryBusy || compositionActive}
      onPause={() => transition('pause')} onExit={() => transition('exit')}>
      <div className="study-preview" ref={view}>
      {mutation.error && <StatusNote warning announce>{studyText('study.state.error')}</StatusNote>}
      {(!online || save.retrying || lock.retrying || submit.retrying || skip.retrying || pause.retrying || exit.retrying) && <StatusNote warning announce>{studyText('study.state.offline')}</StatusNote>}
      {question.phase === 'CHALLENGE_PENDING' && <ChallengePending question={question} onSkip={() => transition('skip')} busy={mutation.isPending}
        onDeliveryBusy={setDeliveryBusy} />}
      {question.phase === 'RECONSIDERATION' && !editable && <SystemScreen state="error" />}
      {editable && interaction.type === 'Q1' && initial.current.answer.type === 'Q1' && (
        <Q1Screen {...props} options={interaction.options.map(({ id, text }) => ({ id, label: text }))}
          initialChoice={initial.current.answer.optionId ?? undefined} onChoice={(optionId) => {
            const previous = drafts.current.current.answer;
            if (previous.type !== 'Q1' || previous.optionId === optionId || committing.current) return;
            void events.emit({ attemptId: question.attemptId, phase, eventType: 'ANSWER_SELECTED', payload: { previousOptionId: previous.optionId, optionId } });
            change({ answer: { type: 'Q1', optionId } });
          }} />
      )}
      {editable && interaction.type === 'Q4' && answer.type === 'Q4' && (
        <TaskFrame {...props} kind="Q4" answerComplete={interaction.slots.every(({ id }) => Boolean(answer.placements[id]))}>
          <Q4Editor slots={interaction.slots} cards={interaction.cards} placements={answer.placements} disabled={props.disabled}
            onEdit={(edit) => {
              if (committing.current) return;
              void events.emit({ ...edit, attemptId: question.attemptId, phase });
              change({ answer: { type: 'Q4', placements: edit.payload.stateAfter } });
            }} />
        </TaskFrame>
      )}
      {editable && interaction.type === 'Q5' && answer.type === 'Q5' && initial.current.answer.type === 'Q5' && (
        <TaskFrame {...props} kind="Q5" answerComplete={!compositionActive && interaction.segments.every((part) => part.type === 'TEXT' || Boolean(answer.responses[part.id]?.trim()))}>
          <Q5Editor segments={interaction.segments} initial={initial.current.answer.responses} maxChars={interaction.maxChars}
            onEdit={(id, value) => {
              const previous = drafts.current.current.answer;
              if (previous.type === 'Q5' && !committing.current) {
                bursts.record(id, previous.responses[id] ?? '', value);
                change({ answer: { type: 'Q5', responses: { ...previous.responses, [id]: value } } });
              }
            }}
            onBlur={(id) => bursts.flush(id)}
            onComposition={(id, active) => {
              if (active) composing.current.add(id);
              else composing.current.delete(id);
              setCompositionActive(Boolean(composing.current.size));
            }}
          />
        </TaskFrame>
      )}
      </div>
    </StudyWorkLayout>
  );
}
