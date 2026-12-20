import { attemptMetrics } from '@logina/domain/study';

/** One definition per column: the writers and data_dictionary.json both read this file. */
export interface Column {
  name: string;
  type: 'string' | 'integer' | 'boolean' | 'timestamp' | 'object' | 'array';
  unit: string | null;
  nullable: boolean;
  description: string;
}

const column = (type: Column['type'], name: string, description: string, nullable = false, unit: string | null = null): Column => ({
  name,
  type,
  unit,
  nullable,
  description,
});
const str = (name: string, description: string, nullable = false) => column('string', name, description, nullable);
const int = (name: string, description: string, nullable = false, unit: string | null = null) =>
  column('integer', name, description, nullable, unit);
const bool = (name: string, description: string, nullable = false) => column('boolean', name, description, nullable);
const time = (name: string, description: string, nullable = false) => column('timestamp', name, description, nullable, 'ISO 8601 UTC');
const obj = (name: string, description: string, nullable = false) => column('object', name, description, nullable);
const list = (name: string, description: string) => column('array', name, description);

const SESSION = str('analysis_session_id', 'Pseudonymous session ID.');
const ATTEMPT = str('analysis_attempt_id', 'Pseudonymous attempt ID.');

const sessions = [
  SESSION,
  str('study_id', 'Study.'),
  str('study_version', 'Content version the session was pinned to.'),
  obj('pins', 'Versions of the forms, texts, scoring, allocation policy and metrics.'),
  str('status', 'Session status.'),
  str('end_reason', 'COMPLETED, EXITED or EXPIRED.', true),
  str('form_b', 'Final consent decision.'),
  time('started_at', 'Server clock.', true),
  time('ended_at', 'Server clock.', true),
  int('elapsed_ms', 'Start to end, server clock.', true, 'ms'),
  int('paused_ms', 'Time paused, server clock.', false, 'ms'),
  int('pause_count', 'Pauses.'),
  int('total_questions', 'Questions in the session.'),
  int('completed_count', 'Attempts completed.'),
  int('skipped_count', 'Attempts skipped.'),
  list('flags', 'Session quality flags.'),
];

const attempts = [
  SESSION,
  ATTEMPT,
  int('question_index', 'Position in the session, from 1.'),
  str('question_id', 'Content ID.'),
  str('question_version', 'Content version.'),
  str('type', 'Q1, Q4 or Q5.'),
  str('condition', 'Reserved condition: CC, MC or NONE.'),
  str('analysis_assignment_id', 'Pseudonymous challenge assignment ID.', true),
  str('challenge_id', 'Assigned challenge text.', true),
  str('phase', 'Last phase.'),
  str('outcome', 'Outcome.', true),
  str('exposure_status', 'How far the challenge got: assigned, delivered, displayed. Display is not proof of reading.'),
  obj('initial', 'Locked answer, confidence and score.', true),
  obj('final', 'Submitted answer, confidence and score.', true),
  obj('flags', 'Quality flags of the attempt and of each phase.'),
];

const clientEvents = [
  SESSION,
  str('analysis_event_id', 'Pseudonymous event ID.'),
  str('analysis_attempt_id', 'Pseudonymous attempt ID; empty for session events.', true),
  str('event_type', 'Event type.'),
  str('phase', 'Phase the browser was in.'),
  str('sequence_epoch_id', 'Browser counter epoch.'),
  int('sequence_number', 'Order within the epoch.'),
  str('clock_segment_id', 'One page load.'),
  int('elapsed_ms', 'Monotonic time within the segment.', false, 'ms'),
  time('client_timestamp', 'Browser wall clock; never used for ordering.'),
  obj('payload', 'Event payload. Explanation text is never in an event.'),
  bool('late', 'Arrived after the session ended.'),
];

const serverEvents = [
  SESSION,
  str('analysis_event_id', 'Pseudonymous event ID.'),
  str('analysis_attempt_id', 'Pseudonymous attempt ID.', true),
  str('analysis_assignment_id', 'Pseudonymous challenge assignment ID.', true),
  str('event_type', 'Server event type.'),
  int('server_sequence', 'Order within the session.'),
  int('state_version', 'Session state version after the transition.'),
  str('status', 'Session status.'),
  str('stage', 'Session stage.'),
  str('attempt_phase', 'Attempt phase.', true),
  str('attempt_outcome', 'Attempt outcome.', true),
  str('end_reason', 'End reason.', true),
  obj('client_action_time', 'Time the browser gave for the action.', true),
  time('committed_at', 'Server clock.'),
];

const evaluations = [
  SESSION,
  ATTEMPT,
  str('analysis_assignment_id', 'Pseudonymous challenge assignment ID.'),
  str('status', 'Evaluation status.'),
  str('intent', 'What the participant said the challenge did.', true),
  str('explanation', 'Free text; present only for recipients allowed to read it.', true),
];

const summary = [
  ...sessions,
  int('attempts_challenged', 'Attempts whose challenge was delivered.'),
  int('answers_changed', 'Attempts whose final answer differs from the initial one.'),
];

const METRICS = Object.keys(
  attemptMetrics({
    type: 'Q1',
    opened: false,
    delivered: false,
    events: [],
    lock: null,
    submit: null,
    skip: null,
    evaluation: null,
    pauses: [],
    initial: null,
    final: null,
    partial: { initial: false, reconsideration: false },
    discontinuity: { initial: false, reconsideration: false },
  }).metrics,
);

export const activeColumn = (metric: string) => metric.replace(/_ms$/, '_active_ms');

const analysis = [
  SESSION,
  ATTEMPT,
  int('question_index', 'Position in the session, from 1.'),
  str('question_id', 'Content ID.'),
  str('type', 'Q1, Q4 or Q5.'),
  str('condition', 'Reserved condition: CC, MC or NONE.'),
  str('outcome', 'Outcome.', true),
  str('exposure_status', 'How far the challenge got.'),
  int('initial_selection_count', 'Answer actions before the lock.', true),
  int('initial_revision_count', 'Initial actions that changed an existing choice.', true),
  int('final_revision_count', 'Answer actions in reconsideration.', true),
  int('initial_confidence_change_count', 'Confidence changes before the lock.', true),
  int('final_confidence_change_count', 'Confidence changes in reconsideration.', true),
  bool('answer_changed', 'Final answer differs from the initial one.', true),
  str('correctness_transition', 'Correct or incorrect before and after.', true),
  ...METRICS.flatMap((metric) => [
    int(metric, `${metric.replace(/_ms$/, '')}, between client times.`, true, 'ms'),
    str(`${metric}_status`, 'Why the value is present or absent.'),
    int(activeColumn(metric), 'The value without pauses.', true, 'ms'),
  ]),
  list('flags', 'Quality flags of the attempt and of each phase.'),
];

export const TABLES = {
  'sessions.jsonl': sessions,
  'attempts.jsonl': attempts,
  'client_events.jsonl': clientEvents,
  'server_events.jsonl': serverEvents,
  'evaluations.jsonl': evaluations,
  'session_summary.csv': summary,
  'task_analysis.csv': analysis,
} satisfies Record<string, Column[]>;

export type Table = keyof typeof TABLES;
export type Row = Record<string, unknown>;

const cell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const text = Array.isArray(value) ? value.join(';') : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** Writes exactly the defined columns, in order; a row that misses one is a bug. */
export function writeTable(table: Table, rows: Row[]): string {
  const names = TABLES[table].map((c) => c.name);
  const value = (row: Row, name: string) => {
    if (row[name] === undefined) throw new Error(`${table} has no value for ${name}.`);
    return row[name];
  };
  if (table.endsWith('.csv')) {
    return [names.join(','), ...rows.map((row) => names.map((name) => cell(value(row, name))).join(','))].join('\n') + '\n';
  }
  return rows.map((row) => `${JSON.stringify(Object.fromEntries(names.map((name) => [name, value(row, name)])))}\n`).join('');
}

export const dictionary = (metricVersion: string) =>
  Object.entries(TABLES).flatMap(([file, columns]) => columns.map(({ name, ...rest }) => ({ file, column: name, ...rest, metricVersion })));
