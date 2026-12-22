import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { CorrectAnswer } from '@logina/contracts/study';
import { useStudyAction } from '../api/actions';
import { useStudyApi } from '../api/provider';
import { applySession, studySessionKey, useStudySession } from '../api/session';
import { StudyApiError, StudyIdentityLost } from '../api/study-api';
import { studyOutbox, useStudyEvents } from '../events/use-study-events';
import { useStudyText } from '../i18n';
import { StudyLayout } from '../layout/StudyLayout';
import { StatusNote } from '../layout/components';
import { AboutScreen, CompleteScreen, DebriefScreen } from './end';
import { FormBScreen } from './entry';
import { contactText, ResourceState } from './entry-routes';
import { IdentityNotice } from './identity';

function useAbout() {
  const api = useStudyApi();
  return useQuery({ queryKey: ['study', 'about'], queryFn: () => api.getAbout(), retry: false });
}

function TailDelivery({ sessionId }: { sessionId: string }) {
  useStudyEvents(sessionId);
  return null;
}

export function AboutRoute() {
  const about = useAbout();
  return (
    <StudyLayout>
      {about.data ? <AboutScreen title={about.data.title} body={about.data.body} contact={contactText(about.data.contact)} /> : <ResourceState query={about} />}
    </StudyLayout>
  );
}

function showAnswer(answer: CorrectAnswer | null) {
  switch (answer?.type) {
    case 'Q1': return answer.optionText;
    case 'Q4': return answer.placements.map(({ slotText, cardText }) => ({ label: slotText, value: cardText }));
    case 'Q5': return answer.blanks.map(({ label, acceptedText }) => ({ label, value: acceptedText }));
    default: return undefined;
  }
}

export function DebriefRoute() {
  const api = useStudyApi();
  const client = useQueryClient();
  const studyText = useStudyText();
  const { data: session } = useStudySession();
  const acknowledge = useStudyAction('acknowledgeDebrief');
  const debrief = useQuery({
    queryKey: ['study', 'debrief', session?.sessionId],
    retry: false,
    queryFn: async () => {
      try {
        const result = await api.getDebrief();
        if (applySession(client, result.session) === 'stale') void client.invalidateQueries({ queryKey: studySessionKey });
        return result.debrief;
      } catch (error) {
        if (error instanceof StudyApiError && [401, 403, 409].includes(error.status)) void client.invalidateQueries({ queryKey: studySessionKey });
        throw error;
      }
    },
  });
  const action = useMutation({
    mutationFn: () => acknowledge.run({ baseVersion: session!.stateVersion, debriefVersion: debrief.data!.debriefVersion }),
  });
  if (action.error instanceof StudyIdentityLost) return <StudyLayout><IdentityNotice /></StudyLayout>;
  if (!debrief.data) return <StudyLayout><ResourceState query={debrief} /></StudyLayout>;
  const { title, body, contact, withdrawal, items } = debrief.data;
  return (
    <StudyLayout>
      {session && <TailDelivery sessionId={session.sessionId} />}
      {acknowledge.retrying && <StatusNote warning announce>{studyText('study.state.offline')}</StatusNote>}
      {action.isError && <StatusNote warning announce>{studyText('study.state.error')}</StatusNote>}
      <DebriefScreen title={title} body={body} contact={contactText(contact)} expired={session?.endReason === 'EXPIRED'}
        withdrawal={withdrawal.instructions + ' ' + withdrawal.deadlineText}
        items={items.map((item) => ({
          id: item.attemptId, number: item.questionIndex, question: item.questionText, feedback: item.deliveredChallenge,
          explanation: item.correction, answer: showAnswer(item.correctAnswer),
        }))}
        busy={action.isPending} onRead={() => action.mutate()} />
    </StudyLayout>
  );
}

export function FinalConsentRoute() {
  const api = useStudyApi();
  const client = useQueryClient();
  const { data: session } = useStudySession();
  const studyText = useStudyText();
  const form = useQuery({
    queryKey: ['study', 'final-form', session?.sessionId],
    enabled: Boolean(session?.sessionId),
    retry: false,
    queryFn: async () => {
      try {
        const result = await api.getFinalForm();
        if (applySession(client, result.session) === 'stale') void client.invalidateQueries({ queryKey: studySessionKey });
        return result.formB;
      } catch (error) {
        if (error instanceof StudyApiError && [401, 403, 409].includes(error.status)) void client.invalidateQueries({ queryKey: studySessionKey });
        throw error;
      }
    },
  });
  const finalConsent = useStudyAction('finalConsent');
  const [revision, setRevision] = useState(0);
  const action = useMutation({
    mutationFn: ({ accepted, checked }: { accepted: boolean; checked: readonly string[] }) => {
      const { version, statements } = form.data!;
      return finalConsent.run({
        baseVersion: session!.stateVersion, consentVersion: version, decision: accepted ? 'ACCEPTED' : 'DECLINED',
        acknowledgements: accepted ? Object.fromEntries(statements.map(({ id }) => [id, checked.includes(id)])) : {},
      });
    },
    onError: async (error) => {
      if (error instanceof StudyApiError && error.body.code === 'INVALID_CONSENT_VERSION') {
        await form.refetch();
        setRevision((value) => value + 1);
      }
    },
  });
  if (action.error instanceof StudyIdentityLost) return <StudyLayout><IdentityNotice /></StudyLayout>;
  if (!form.data) return <StudyLayout><ResourceState query={form} /></StudyLayout>;
  return (
    <StudyLayout>
      {session && <TailDelivery sessionId={session.sessionId} />}
      {finalConsent.retrying && <StatusNote warning announce>{studyText('study.state.offline')}</StatusNote>}
      {action.isError && <StatusNote warning announce>{studyText(action.error instanceof StudyApiError && action.error.body.code === 'INVALID_CONSENT_VERSION' ? 'study.consent.changed' : 'study.state.error')}</StatusNote>}
      <FormBScreen key={revision} {...form.data} busy={action.isPending} onDecision={(accepted, checked) => action.mutate({ accepted, checked })} />
    </StudyLayout>
  );
}

export function CompletionRoute() {
  const { data: session } = useStudySession();
  const client = useQueryClient();
  const api = useStudyApi();
  const blocked = session?.access === 'BLOCKED';
  const sessionId = session?.sessionId;
  useEffect(() => {
    if (!blocked || !sessionId) return;
    client.removeQueries({ queryKey: ['study', 'completion'] });
    client.removeQueries({ queryKey: ['study', 'code'] });
    void studyOutbox(sessionId).purge();
  }, [blocked, client, sessionId]);
  const completion = useQuery({
    queryKey: ['study', 'completion', sessionId],
    enabled: Boolean(sessionId) && !blocked,
    retry: false,
    queryFn: async () => {
      try {
        const result = await api.getCompletion();
        if (applySession(client, result.session) === 'stale') void client.invalidateQueries({ queryKey: studySessionKey });
        return result.completion;
      } catch (error) {
        if (error instanceof StudyApiError && [401, 403, 409].includes(error.status)) void client.invalidateQueries({ queryKey: studySessionKey });
        throw error;
      }
    },
  });
  if (blocked) return <StudyLayout><BlockedCompletion /></StudyLayout>;
  if (!completion.data) return <StudyLayout><ResourceState query={completion} /></StudyLayout>;
  const data = completion.data;
  return <StudyLayout>
    {sessionId && <TailDelivery sessionId={sessionId} />}
    <CompleteScreen code={data.participantCode} title={data.title} body={data.body}
      withdrawal={[data.withdrawal.instructions, data.withdrawal.deadlineText, contactText(data.contact)].join(' ')} />
  </StudyLayout>;
}

function BlockedCompletion() {
  const about = useAbout();
  return <CompleteScreen blocked contact={about.data ? contactText(about.data.contact) : undefined} />;
}
