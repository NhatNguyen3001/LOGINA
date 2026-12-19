import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Answer, type Draft, type Evidence, type ParticipantQuestion, type SessionView } from '@logina/contracts/study';
import { useStudyAction } from '../api/actions';
import { useStudyApi } from '../api/provider';
import { applySession, studySessionKey, useStudySession } from '../api/session';
import { StudyApiError, StudyIdentityLost } from '../api/study-api';
import { useStudyText } from '../i18n';
import { StudyLayout } from '../layout/StudyLayout';
import { StatusNote } from '../layout/components';
import { ResourceState } from '../screens/entry-routes';
import { Q1Screen, TaskFrame, type DisplayEvidence, type TaskProps } from '../screens/task';
import { SystemScreen } from '../screens/system';
import { captureActionTime } from './action-time';
import { useDraft } from './use-draft';
import { useEditLock } from './use-edit-lock';
import { Q4Editor } from './Q4Editor';
import { Q5Editor } from './Q5Editor';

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
    queryKey: ['study', 'task', session?.sessionId, session?.currentAttemptId, session?.currentPhase],
    enabled: editing.state === 'editing' && Boolean(session?.currentAttemptId),
    retry: false,
    queryFn: async () => {
      try {
        const result = await api.getTask();
        if (applySession(queryClient, result.session) === 'stale') void queryClient.invalidateQueries({ queryKey: studySessionKey });
        return result;
      } catch (error) {
        if (error instanceof StudyApiError && [409, 410].includes(error.status)) void queryClient.invalidateQueries({ queryKey: studySessionKey });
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
  const initial = useRef(question.draft);
  const committing = useRef(false);
  const composing = useRef(new Set<string>());
  const [compositionActive, setCompositionActive] = useState(false);
  const drafts = useDraft(initial.current, question.draftSeq, (draft, draftSeq) => {
    if (question.phase === 'CHALLENGE_PENDING') throw new Error('Study draft is read-only');
    return api.saveDraft({ attemptId: question.attemptId, phase: question.phase, draftSeq, draft });
  });
  const mutation = useMutation({
    mutationFn: async () => {
      await drafts.flush();
      const draft = drafts.current.current;
      const answer = Answer.parse(draft.answer);
      if (draft.confidence === null) throw new Error('Confidence is required');
      return lock.run({
        attemptId: question.attemptId, baseVersion: session.stateVersion, answer, confidence: draft.confidence,
        actionTime: captureActionTime(session.sessionId), pendingEvents: [],
      });
    },
    onSettled: () => { committing.current = false; },
  });

  function change(patch: Partial<Draft>) {
    if (!committing.current) drafts.update({ ...drafts.current.current, ...patch });
  }

  if (mutation.error instanceof StudyIdentityLost) return <StudyLayout><SystemScreen state="identity" /></StudyLayout>;
  const props: TaskProps = {
    prompt: question.questionText, additionalEvidence: question.evidence.map(displayEvidence),
    initialConfidence: initial.current.confidence ?? undefined, levels: question.confidenceLevels,
    save: drafts.status, disabled: mutation.isPending,
    onConfidence: (confidence) => change({ confidence }),
    onCommit: () => {
      if (committing.current || composing.current.size) return;
      committing.current = true;
      mutation.mutate();
    },
  };
  const { interaction } = question;
  const answer = drafts.draft.answer;
  const progress = studyText('study.common.progress', { current: question.questionIndex, total: question.totalQuestions });
  return (
    <StudyLayout progress={progress} footer={false}>
      {mutation.error && <StatusNote warning announce>{studyText('study.state.error')}</StatusNote>}
      {lock.retrying && <StatusNote warning announce>{studyText('study.state.offline')}</StatusNote>}
      {question.phase !== 'INITIAL_ANSWERING' && <SystemScreen state="loading" standalone />}
      {question.phase === 'INITIAL_ANSWERING' && interaction.type === 'Q1' && initial.current.answer.type === 'Q1' && (
        <Q1Screen {...props} options={interaction.options.map(({ id, text }) => ({ id, label: text }))}
          initialChoice={initial.current.answer.optionId ?? undefined} onChoice={(optionId) => change({ answer: { type: 'Q1', optionId } })} />
      )}
      {question.phase === 'INITIAL_ANSWERING' && interaction.type === 'Q4' && answer.type === 'Q4' && (
        <TaskFrame {...props} kind="Q4" answerComplete={interaction.slots.every(({ id }) => Boolean(answer.placements[id]))}>
          <Q4Editor slots={interaction.slots} cards={interaction.cards} placements={answer.placements} disabled={mutation.isPending}
            onEdit={({ payload }) => change({ answer: { type: 'Q4', placements: payload.stateAfter } })} />
        </TaskFrame>
      )}
      {question.phase === 'INITIAL_ANSWERING' && interaction.type === 'Q5' && answer.type === 'Q5' && initial.current.answer.type === 'Q5' && (
        <TaskFrame {...props} kind="Q5" answerComplete={!compositionActive && interaction.segments.every((part) => part.type === 'TEXT' || Boolean(answer.responses[part.id]?.trim()))}>
          <Q5Editor segments={interaction.segments} initial={initial.current.answer.responses} maxChars={interaction.maxChars}
            onEdit={(id, value) => {
              const previous = drafts.current.current.answer;
              if (previous.type === 'Q5') change({ answer: { type: 'Q5', responses: { ...previous.responses, [id]: value } } });
            }}
            onComposition={(id, active) => {
              if (active) composing.current.add(id);
              else composing.current.delete(id);
              setCompositionActive(Boolean(composing.current.size));
            }}
          />
        </TaskFrame>
      )}
    </StudyLayout>
  );
}
