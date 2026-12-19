import { IdentityNotice } from '../screens/identity';
import { useEffect, useRef, useState } from 'react';
import type { ParticipantQuestion } from '@logina/contracts/study';
import { useStudyAction } from '../api/actions';
import { StudyIdentityLost } from '../api/study-api';
import { studyConfig } from '../config';
import { PendingScreen } from '../screens/task';
import { SkipDialog } from '../screens/system';

function lockedAnswer(question: ParticipantQuestion) {
  const { interaction, draft: { answer } } = question;
  if (interaction.type === 'Q1' && answer.type === 'Q1') return interaction.options.find(({ id }) => id === answer.optionId)?.text;
  if (interaction.type === 'Q4' && answer.type === 'Q4') return interaction.slots.map(({ id, text }) =>
    <p key={id}>{text} {' · '} {interaction.cards.find((card) => card.id === answer.placements[id])?.text}</p>);
  if (interaction.type === 'Q5' && answer.type === 'Q5') return interaction.segments.map((segment) => segment.type === 'TEXT' ? segment.text : answer.responses[segment.id]).join('');
}

export function ChallengePending({ question, onSkip, busy, onDeliveryBusy }: { question: ParticipantQuestion; onSkip: () => void; busy: boolean; onDeliveryBusy?: (busy: boolean) => void }) {
  const { run, busy: waiting } = useStudyAction('challenge');
  const runRef = useRef(run);
  useEffect(() => { runRef.current = run; }, [run]);
  const [key] = useState(() => crypto.randomUUID());
  const [failures, setFailures] = useState(0);
  const [identityLost, setIdentityLost] = useState(false);
  const requested = useRef(false);
  const deliver = useRef(false);

  function request() {
    if (deliver.current) return;
    deliver.current = true;
    onDeliveryBusy?.(true);
    void runRef.current({ attemptId: question.attemptId }, { key, maxRetries: 0 }).catch((error: unknown) => {
      if (error instanceof StudyIdentityLost) setIdentityLost(true);
      else if (!(error instanceof DOMException && error.name === 'AbortError')) setFailures((value) => value + 1);
    }).finally(() => { deliver.current = false; onDeliveryBusy?.(false); });
  }
  const requestRef = useRef(request);
  useEffect(() => { requestRef.current = request; }, [request]);
  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (!mounted || requested.current) return;
      requested.current = true;
      requestRef.current();
    });
    return () => { mounted = false; };
  }, []);

  if (identityLost) return <IdentityNotice />;
  return <PendingScreen prompt={question.questionText} answer={lockedAnswer(question)}
    failed={failures > 0 && !waiting} canSkip={failures >= studyConfig.challengeRetryLimit} onRetry={busy ? undefined : request}
    skipControl={<SkipDialog onSkip={onSkip} disabled={busy || waiting} />} />;
}
