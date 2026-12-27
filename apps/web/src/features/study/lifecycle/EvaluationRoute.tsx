import { IdentityNotice } from '../screens/identity';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import type { EvaluationView, SessionView } from '@logina/contracts/study';
import { useStudyAction } from '../api/actions';
import { useStudyApi } from '../api/provider';
import { applySession, studySessionKey, useStudySession } from '../api/session';
import { StudyApiError, StudyIdentityLost } from '../api/study-api';
import { EditBursts } from '../events/bursts';
import { readStudyClock } from '../events/clock';
import { useStudyDisplay } from '../events/display';
import { useLeaving } from '../events/use-leaving';
import { useStudyEvents } from '../events/use-study-events';
import { useStudyText } from '../i18n';
import { StudyLayout } from '../layout/StudyLayout';
import { StatusNote } from '../layout/components';
import { useHeadingFocus } from '../layout/use-heading-focus';
import { ResourceState } from '../screens/entry-routes';
import { SkipDialog, SystemScreen } from '../screens/system';
import { EvaluationScreen } from '../screens/task';
import { startingDraft, useDraft } from '../task/use-draft';
import { useEditLock } from '../task/use-edit-lock';
import { useOnline } from './countdown';
import { StudyWorkLayout } from './StudyWorkLayout';

export function EvaluationRoute() {
  const api = useStudyApi();
  const client = useQueryClient();
  const { data: session } = useStudySession();
  const editing = useEditLock(session?.sessionId);
  // Every visit asks the server, as in TaskRoute.
  const [visit] = useState(() => crypto.randomUUID());
  const query = useQuery({
    queryKey: ['study', 'evaluation', visit, session?.sessionId, session?.currentEvaluationAttemptId, session?.stateVersion],
    enabled: Boolean(session?.currentEvaluationAttemptId) && editing.state === 'editing',
    retry: false,
    gcTime: 0,
    queryFn: async () => {
      try {
        const result = await api.getEvaluation();
        if (applySession(client, result.session) === 'stale') void client.invalidateQueries({ queryKey: studySessionKey });
        return result;
      } catch (error) {
        if (error instanceof StudyApiError && [401, 409, 410].includes(error.status)) void client.invalidateQueries({ queryKey: studySessionKey });
        throw error;
      }
    },
  });
  if (editing.state === 'other') return <StudyLayout><SystemScreen state="otherTab" onRetry={editing.retry} /></StudyLayout>;
  if (!session || !query.data || query.data.evaluation.attemptId !== session.currentEvaluationAttemptId) {
    return <StudyLayout><ResourceState query={query} /></StudyLayout>;
  }
  return <EvaluationViewRoute key={query.data.evaluation.attemptId} evaluation={query.data.evaluation} session={session} />;
}

type Transition = 'SUBMITTED' | 'SKIPPED' | 'pause' | 'exit';

function EvaluationViewRoute({ evaluation, session }: { evaluation: EvaluationView; session: SessionView }) {
  const api = useStudyApi();
  const studyText = useStudyText();
  const events = useStudyEvents(session.sessionId);
  const online = useOnline();
  const root = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const composing = useRef(false);
  const save = useStudyAction('saveEvaluationDraft');
  const submit = useStudyAction('submitEvaluation');
  const pause = useStudyAction('pause');
  const exit = useStudyAction('exit');
  const { attemptId } = evaluation;
  const draftKey = attemptId + ':EVALUATION';
  const [start] = useState(() => startingDraft(draftKey, evaluation.draft, evaluation.draftSeq));
  const initial = start.value;
  const displayReady = useStudyDisplay(root, 'EVALUATION_DISPLAYED', attemptId, evaluation.assignmentId, events.emit);

  const drafts = useDraft(draftKey, start, (draft, draftSeq, options) => save.run({ attemptId, ...draft, draftSeq }, options));
  const bursts = useMemo(() => new EditBursts((_key, previous, next, time) => {
    void events.emit({ attemptId, phase: 'EVALUATION', eventType: 'EXPLANATION_UPDATED', payload: { previousLength: previous.length, length: next.length } }, time);
  }), [attemptId, events]);
  useLeaving(() => bursts.flushAll());
  useHeadingFocus(root);

  const action = useMutation({
    mutationFn: async ({ transition, time }: { transition: Transition; time: ReturnType<typeof readStudyClock> }) => {
      const prepared = await events.outbox.prepare(attemptId, time);
      try {
        await drafts.settle();
        const req = { ...prepared, baseVersion: session.stateVersion };
        const value = drafts.current.current;
        const response = transition === 'pause' ? await pause.run(req) : transition === 'exit' ? await exit.run(req)
          : await submit.run({ ...req, attemptId, decision: transition, intent: transition === 'SUBMITTED' ? value.intent : null,
            explanation: transition === 'SUBMITTED' ? value.explanation : null });
        drafts.close(transition === 'pause');
        await events.outbox.finish(prepared.pendingEvents, response.eventAck);
        void events.outbox.flush(api);
      } catch (error) {
        await events.outbox.finish(prepared.pendingEvents);
        throw error;
      }
    },
    onSettled: () => { inFlight.current = false; },
  });
  function transition(kind: Transition) {
    // Leaving the field ends a Vietnamese word still being typed, which puts it in the draft.
    if (composing.current && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (inFlight.current || composing.current || (kind === 'SUBMITTED' && drafts.current.current.intent === null)) return;
    inFlight.current = true;
    bursts.flushAll();
    action.mutate({ transition: kind, time: readStudyClock() });
  }
  if (drafts.identityLost || action.error instanceof StudyIdentityLost) return <StudyLayout><IdentityNotice /></StudyLayout>;
  return (
    <StudyWorkLayout session={session} index={evaluation.questionIndex} total={session.totalQuestions} disabled={action.isPending}
      onExit={() => transition('exit')} onPause={() => transition('pause')}>
      <div ref={root} className="study-preview">
        {(!online || save.retrying || submit.retrying || pause.retrying || exit.retrying) && <StatusNote warning announce>{studyText('study.state.offline')}</StatusNote>}
        {action.isError && <StatusNote warning announce>{studyText('study.state.error')}</StatusNote>}
        <EvaluationScreen number={evaluation.questionIndex} question={evaluation.questionText} feedback={evaluation.challengeText}
          prompt={evaluation.prompt} options={evaluation.options} initialChoice={initial.intent ?? undefined}
          initialExplanation={initial.explanation ?? ''} explanationLimit={evaluation.explanationAllowed ? evaluation.explanationMaxLength : undefined}
          save={drafts.status} disabled={action.isPending || !displayReady} busy={action.isPending && action.variables.transition === 'SUBMITTED'} onSend={() => transition('SUBMITTED')}
          skipControl={<SkipDialog evaluation disabled={action.isPending} onSkip={() => transition('SKIPPED')} />}
          onIntent={(id) => {
            const intent = evaluation.options.find((option) => option.id === id)?.id;
            const previousIntent = drafts.current.current.intent;
            if (!intent || previousIntent === intent || inFlight.current) return;
            void events.emit({ attemptId, phase: 'EVALUATION', eventType: 'CHALLENGE_INTENT_SELECTED', payload: { previousIntent, intent } });
            drafts.update({ ...drafts.current.current, intent });
          }}
          onExplanation={(explanation) => {
            if (inFlight.current) return;
            bursts.record('explanation', drafts.current.current.explanation ?? '', explanation);
            drafts.update({ ...drafts.current.current, explanation: explanation || null });
          }}
          onExplanationBlur={() => bursts.flush('explanation')}
          onExplanationComposition={(active) => { composing.current = active; }}
        />
      </div>
    </StudyWorkLayout>
  );
}
