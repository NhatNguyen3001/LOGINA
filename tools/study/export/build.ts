import type { QuestionContent, RecipientClass } from '@logina/contracts/study/internal';
import { attemptMetrics, score, sessionQuality, type AttemptTrace, type QualityInput } from '@logina/domain/study';
import { analysisId } from '../analysis-id.js';
import { activeColumn, type Row, type Table } from './columns.js';
import type { SessionData } from './read.js';

export interface BuildOptions {
  key: Buffer;
  recipientClass: RecipientClass;
  thresholds: QualityInput['thresholds'];
  /** The content of the exported version: its answer keys score the commits again. */
  questions: readonly QuestionContent[];
}

function traceOf({ attempt, initial, final, delivery, response }: SessionData['attempts'][number], data: SessionData): AttemptTrace {
  const { attemptId } = attempt;
  const pauses: AttemptTrace['pauses'] = [];
  let paused = null;
  for (const event of data.serverEvents) {
    if (event.eventType === 'SESSION_PAUSED') paused = event.clientActionTime;
    if (event.eventType !== 'SESSION_RESUMED' || !paused || !event.clientActionTime) continue;
    pauses.push({ pause: paused, resume: event.clientActionTime });
    paused = null;
  }
  const skipped = data.serverEvents.find((e) => e.eventType === 'TASK_SKIPPED' && e.attemptId === attemptId)?.clientActionTime;
  const committed = (commit: typeof initial, score: { correct: boolean } | null) =>
    commit && score ? { answer: commit.answer, correct: score.correct } : null;
  return {
    type: attempt.type,
    opened: attempt.openedAt !== null,
    delivered: delivery !== null,
    events: data.clientEvents.filter((e) => e.attemptId === attemptId),
    lock: initial?.actionTime ?? null,
    submit: final?.actionTime ?? null,
    skip: skipped ? { time: skipped, phase: attempt.skippedInPhase === 'INITIAL_ANSWERING' ? 'INITIAL' : 'RECONSIDERATION' } : null,
    evaluation: response?.actionTime ?? null,
    pauses,
    initial: committed(initial, attempt.initialScore),
    final: committed(final, attempt.finalScore),
    partial: { initial: false, reconsideration: false },
    discontinuity: { initial: false, reconsideration: false, evaluation: false },
  };
}

/** The commits are the record; a stored score that disagrees with them is replaced and reported. */
function rescore({ attempt, initial, final }: SessionData['attempts'][number], questions: readonly QuestionContent[]) {
  const mismatches: Array<'INITIAL' | 'FINAL'> = [];
  const key = questions.find((q) => q.questionId === attempt.questionId)?.answerKey;
  const of = (phase: 'INITIAL' | 'FINAL', commit: typeof initial, stored: typeof attempt.initialScore) => {
    if (commit && !key) throw new Error('The content has no question for a committed attempt.');
    const again = commit ? score(commit.answer, key!) : null;
    const same =
      again?.correct === stored?.correct && again?.partsCorrect === stored?.partsCorrect && again?.partsTotal === stored?.partsTotal;
    if (!same) mismatches.push(phase);
    return again;
  };
  const initialScore = of('INITIAL', initial, attempt.initialScore);
  const finalScore = of('FINAL', final, attempt.finalScore);
  return { attempt: { ...attempt, initialScore, finalScore }, mismatches };
}

/** What the browser numbered, whether it said so before or after the session ended. */
function highestMarks({ lastAllocatedSequence, reportedAfterEnd = {} }: SessionData['session']['events']): Record<string, number> {
  const marks = { ...lastAllocatedSequence };
  for (const [epoch, mark] of Object.entries(reportedAfterEnd)) marks[epoch] = Math.max(marks[epoch] ?? 0, mark);
  return marks;
}

/** The rows of one included session. No raw document ID leaves this function. */
export function sessionRows(data: SessionData, { key, recipientClass, thresholds, questions }: BuildOptions) {
  const { session } = data;
  const id = {
    session: analysisId(key, 'session', session.sessionId),
    attempt: (raw: string | null) => (raw === null ? null : analysisId(key, 'attempt', raw)),
    event: (raw: string) => analysisId(key, 'event', raw),
    assignment: (raw: string | null) => (raw === null ? null : analysisId(key, 'assignment', raw)),
  };
  const scoreMismatches: Array<{ analysis_attempt_id: string | null; phase: 'INITIAL' | 'FINAL' }> = [];
  const traced = data.attempts.map((stored) => {
    const { attempt, mismatches } = rescore(stored, questions);
    scoreMismatches.push(...mismatches.map((phase) => ({ analysis_attempt_id: id.attempt(attempt.attemptId), phase })));
    const of = { ...stored, attempt };
    return { ...of, trace: traceOf(of, data) };
  });
  const quality = sessionQuality({
    ended: session.status === 'ENDED',
    events: data.clientEvents,
    marks: highestMarks(session.events),
    rejectedCap: session.events.rejectedCap,
    attempts: traced.map(({ attempt, trace, response }) => ({
      attemptId: attempt.attemptId,
      outcome: attempt.outcome ?? 'NOT_REACHED',
      flags: attempt.flags,
      trace,
      evaluated: response?.decision === 'SUBMITTED',
    })),
    thresholds,
  });

  const attemptRows: Row[] = [];
  const analysisRows: Row[] = [];
  const evaluationRows: Row[] = [];
  let challenged = 0;
  let changed = 0;
  let replayed = 0;
  let mismatched = 0;

  for (const { attempt, initial, final, assignment, delivery, evaluation, response, trace } of traced) {
    const flags = quality.attempts.get(attempt.attemptId)!;
    const has = (phase: 'initial' | 'reconsideration' | 'evaluation', flag: string) => (flags[phase] as string[]).includes(flag);
    for (const [phase, commit] of [['initial', initial], ['reconsideration', final]] as const) {
      if (!commit) continue;
      if (has(phase, 'STATE_MISMATCH')) mismatched++;
      else replayed++;
    }
    const { metrics, ...counts } = attemptMetrics({
      ...trace,
      partial: { initial: has('initial', 'PARTIAL_TRACE'), reconsideration: has('reconsideration', 'PARTIAL_TRACE') },
      discontinuity: {
        initial: has('initial', 'CLOCK_DISCONTINUITY'),
        reconsideration: has('reconsideration', 'CLOCK_DISCONTINUITY'),
        evaluation: has('evaluation', 'CLOCK_DISCONTINUITY'),
      },
    });
    const displayed = trace.events.some((e) => e.eventType === 'CHALLENGE_DISPLAYED');
    const exposure = !assignment ? 'NOT_ASSIGNED' : !delivery ? 'ASSIGNED_NOT_DELIVERED' : displayed ? 'DISPLAYED' : 'DELIVERED_NOT_DISPLAYED';
    if (delivery) challenged++;
    if (counts.answer_changed) changed++;

    const ids = { analysis_session_id: id.session, analysis_attempt_id: id.attempt(attempt.attemptId) };
    const commitOf = (commit: typeof initial, score: typeof attempt.initialScore) =>
      commit && { answer: commit.answer, confidence: commit.confidence, score };
    const common = {
      ...ids,
      question_index: attempt.index,
      question_id: attempt.questionId,
      type: attempt.type,
      condition: attempt.conditionReservation,
      outcome: attempt.outcome,
      exposure_status: exposure,
    };
    attemptRows.push({
      ...common,
      question_version: attempt.questionVersion,
      analysis_assignment_id: id.assignment(assignment?.assignmentId ?? null),
      challenge_id: assignment?.challengeId ?? null,
      phase: attempt.phase,
      initial: commitOf(initial, attempt.initialScore),
      final: commitOf(final, attempt.finalScore),
      flags,
    });
    analysisRows.push({
      ...common,
      ...counts,
      ...Object.fromEntries(
        Object.entries(metrics).flatMap(([name, metric]) => [
          [name, metric.value],
          [`${name}_status`, metric.status],
          [activeColumn(name), metric.active],
        ]),
      ),
      flags: [...new Set([...flags.attempt, ...flags.initial, ...flags.reconsideration, ...flags.evaluation])],
    });
    if (evaluation) {
      evaluationRows.push({
        ...ids,
        analysis_assignment_id: id.assignment(evaluation.assignmentId),
        status: evaluation.status,
        intent: response?.intent ?? null,
        explanation: recipientClass === 'PROCESSED_APPROVED' ? null : (response?.explanation ?? null),
      });
    }
  }

  const clientRows = data.clientEvents.map((event) => ({
    analysis_session_id: id.session,
    analysis_event_id: id.event(event.eventId),
    analysis_attempt_id: id.attempt(event.attemptId),
    event_type: event.eventType,
    phase: event.phase,
    sequence_epoch_id: event.sequenceEpochId,
    sequence_number: event.sequenceNumber,
    clock_segment_id: event.clockSegmentId,
    elapsed_ms: event.elapsedMs,
    client_timestamp: event.clientTimestamp,
    payload: 'assignmentId' in event.payload ? { ...event.payload, assignmentId: id.assignment(event.payload.assignmentId) } : event.payload,
    late: event.late,
  }));
  const serverRows = data.serverEvents.map((event) => ({
    analysis_session_id: id.session,
    analysis_event_id: id.event(event.eventId),
    analysis_attempt_id: id.attempt(event.attemptId),
    analysis_assignment_id: id.assignment(event.assignmentId),
    event_type: event.eventType,
    server_sequence: event.serverSequence,
    state_version: event.stateVersion,
    status: event.status,
    stage: event.stage,
    attempt_phase: event.attemptPhase,
    attempt_outcome: event.attemptOutcome,
    end_reason: event.endReason,
    client_action_time: event.clientActionTime,
    committed_at: event.committedAt,
  }));

  const sessionRow: Row = {
    analysis_session_id: id.session,
    study_id: session.studyId,
    study_version: session.studyVersion,
    pins: session.pins,
    status: session.status,
    end_reason: session.endReason,
    form_b: session.formB.decision,
    started_at: session.startedAt,
    ended_at: session.endedAt,
    elapsed_ms: session.startedAt && session.endedAt ? Date.parse(session.endedAt) - Date.parse(session.startedAt) : null,
    paused_ms: session.pausedMsServer,
    pause_count: session.pauseCount,
    total_questions: session.totalQuestions,
    completed_count: session.completedCount,
    skipped_count: session.skippedCount,
    flags: quality.session,
  };

  const rows: Record<Table, Row[]> = {
    'sessions.jsonl': [sessionRow],
    'attempts.jsonl': attemptRows,
    'client_events.jsonl': clientRows,
    'server_events.jsonl': serverRows,
    'evaluations.jsonl': evaluationRows,
    'session_summary.csv': [{ ...sessionRow, attempts_challenged: challenged, answers_changed: changed }],
    'task_analysis.csv': analysisRows,
  };
  const flags = [
    ...quality.session,
    ...[...quality.attempts.values()].flatMap((f) => [...f.attempt, ...f.initial, ...f.reconsideration, ...f.evaluation]),
  ];
  return { analysisSessionId: id.session, rows, flags, replayed, mismatched, scoreMismatches };
}
