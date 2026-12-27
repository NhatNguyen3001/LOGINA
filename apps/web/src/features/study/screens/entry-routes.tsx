import { IdentityNotice } from './identity';
import { useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useContext, useEffect, useState } from 'react';
import type { Contact } from '@logina/contracts/study';
import { useStudyAction } from '../api/actions';
import { EntryContext } from '../api/guard';
import { useStudyApi, useStudyConflict } from '../api/provider';
import { useStudySession } from '../api/session';
import { StudyApiError, StudyIdentityLost } from '../api/study-api';
import { useStudyText } from '../i18n';
import { StudyLayout } from '../layout/StudyLayout';
import { StatusNote } from '../layout/components';
import { FormAScreen, InstructionsScreen, LandingScreen, NotEligibleScreen } from './entry';
import { SystemScreen } from './system';

export function contactText(contact: Contact) {
  return [contact.name, contact.email, contact.note].filter(Boolean).join(' · ');
}

export function ResourceState({ query }: { query: Pick<UseQueryResult, 'isPending' | 'error' | 'refetch'> }) {
  if (query.isPending) return <SystemScreen state="loading" standalone />;
  return query.error instanceof StudyIdentityLost ? <IdentityNotice /> : <SystemScreen state="error" onRetry={() => void query.refetch()} />;
}

export function useInformation() {
  const api = useStudyApi();
  return useQuery({ queryKey: ['study', 'information'], queryFn: () => api.getInformation(), retry: false });
}

export function useForms() {
  const api = useStudyApi();
  return useQuery({ queryKey: ['study', 'forms'], queryFn: () => api.getForms(), retry: false });
}

export function LandingRoute() {
  const information = useInformation();
  const { setEligibility } = useContext(EntryContext);
  const navigate = useNavigate();
  const [ineligible, setIneligible] = useState(false);

  if (!information.data) return <StudyLayout><ResourceState query={information} /></StudyLayout>;
  const info = information.data;
  return (
    <StudyLayout>
      {!info.collectionOpen ? <SystemScreen state="closed" /> : ineligible ? <NotEligibleScreen /> : (
        <LandingScreen title={info.title} body={info.body} contact={contactText(info.contact)} minimum={info.estimatedMinutes.min}
          maximum={info.estimatedMinutes.max} limit={info.maxMinutes / 60} onContinue={(eligible) => {
            if (!eligible) { setIneligible(true); return; }
            setEligibility({ isAdult: true, isUniversityStudent: true, informationVersion: info.informationVersion });
            void navigate({ to: '/study/consent' });
          }}
        />
      )}
    </StudyLayout>
  );
}

export function ConsentRoute() {
  const forms = useForms();
  const info = useInformation();
  const { eligibility, setEligibility } = useContext(EntryContext);
  const navigate = useNavigate();
  const studyText = useStudyText();
  const create = useStudyAction('createSession');
  const { announce } = useStudyConflict();
  const [formInstance, resetForm] = useState(0);
  const [firstVersion, setFirstVersion] = useState<string>();
  const formVersion = forms.data?.formA.version;
  if (firstVersion === undefined && formVersion !== undefined) setFirstVersion(formVersion);
  const mutation = useMutation({
    mutationFn: (checked: readonly string[]) => {
      const { studyId, studyVersion } = info.data!;
      const { informationVersion, ...answers } = eligibility!;
      const form = forms.data!.formA;
      return create.run({
        studyId, studyVersion, informationVersion, eligibility: answers,
        consent: {
          decision: 'ACCEPTED', consentVersion: form.version,
          acknowledgements: Object.fromEntries(form.statements.map(({ id }) => [id, checked.includes(id)])),
        },
      });
    },
    onSuccess: () => setEligibility(null),
    onError: async (error) => {
      if (error instanceof StudyApiError && error.body.code === 'INVALID_CONSENT_VERSION') {
        await Promise.all([forms.refetch(), info.refetch()]);
        resetForm((old) => old + 1);
      }
    },
  });
  // Consent must refer to the sheet the participant read, so a new one sends them back to read it.
  const unread = !mutation.isPending && Boolean(eligibility && info.data && info.data.informationVersion !== eligibility.informationVersion);
  useEffect(() => {
    if (!unread) return;
    announce();
    setEligibility(null);
  }, [unread, announce, setEligibility]);
  const code = mutation.error instanceof StudyApiError ? mutation.error.body.code : undefined;
  const changed = code === 'INVALID_CONSENT_VERSION' || (firstVersion !== undefined && formVersion !== firstVersion);
  if (code === 'COLLECTION_CLOSED') return <StudyLayout><SystemScreen state="closed" /></StudyLayout>;
  if (mutation.error instanceof StudyIdentityLost) return <StudyLayout><IdentityNotice /></StudyLayout>;
  if (unread) return <StudyLayout><SystemScreen state="loading" standalone /></StudyLayout>;
  if (!forms.data || !info.data) return <StudyLayout><ResourceState query={!forms.data ? forms : info} /></StudyLayout>;
  return (
    <StudyLayout>
      {(changed || mutation.isError) && <StatusNote warning announce>{studyText(changed ? 'study.consent.changed' : 'study.state.error')}</StatusNote>}
      {create.retrying && <StatusNote warning announce>{studyText('study.state.offline')}</StatusNote>}
      <FormAScreen key={formVersion + ':' + formInstance} {...forms.data.formA} busy={mutation.isPending} onDecision={(accepted, checked) => {
        if (accepted) { mutation.mutate(checked); return; }
        setEligibility(null);
        void navigate({ to: '/study', replace: true });
      }} />
    </StudyLayout>
  );
}

export function InstructionsRoute() {
  const api = useStudyApi();
  const { data: session } = useStudySession();
  const code = useQuery({ queryKey: ['study', 'code', session?.sessionId], queryFn: () => api.getCode(), retry: false });
  const start = useStudyAction('start');
  const exit = useStudyAction('exit');
  const studyText = useStudyText();
  const begin = useMutation({ mutationFn: () => start.run({ baseVersion: session!.stateVersion, codeSavedConfirmed: true }) });
  const leave = useMutation({ mutationFn: () => exit.run({ baseVersion: session!.stateVersion, actionTime: null, pendingEvents: [] }) });
  const failure = begin.error ?? leave.error;
  if (failure instanceof StudyApiError && failure.body.code === 'COLLECTION_CLOSED') return <StudyLayout><SystemScreen state="closed" /></StudyLayout>;
  if (failure instanceof StudyIdentityLost) return <StudyLayout><IdentityNotice /></StudyLayout>;
  if (!code.data) return <StudyLayout><ResourceState query={code} /></StudyLayout>;
  return (
    <StudyLayout footer={false}>
      {failure && <StatusNote warning announce>{studyText('study.state.error')}</StatusNote>}
      {(start.retrying || exit.retrying) && <StatusNote warning announce>{studyText('study.state.offline')}</StatusNote>}
      <InstructionsScreen code={code.data.participantCode} busy={begin.isPending || leave.isPending} onStart={() => begin.mutate()} onExit={() => leave.mutate()} />
    </StudyLayout>
  );
}
