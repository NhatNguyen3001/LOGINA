import { researchRowId } from '../src/services/research.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AttemptDTO, ClassTrackingDTO, ConsentResultDTO, MeDTO, RecordedRunsDTO, StudentTaskDTO, TraceDTO, findRestrictedKeys } from '@logina/contracts';
import { Timestamp } from 'firebase-admin/firestore';
import { decodeNested } from '@logina/db';
import { outcomeOf, relationBucket } from '@logina/domain';
import { harness, seedAssigned, type Client, type Harness } from './helpers.js';

let h: Harness;
let a: Client;
let assignmentId: string;
let attemptId: string;
let copyAttemptId: string;
let copyId: string;
const mixId = (): string => `${assignmentId}_mix`;
const traceId = (): string => `${assignmentId}_trace`;
const traceAttemptId = (): string => `att_fakeE_${assignmentId}_trace`;
const emptyId = (): string => `${assignmentId}_empty`;
const fakeAttempts = ['fakeA', 'fakeB', 'fakeC', 'fakeD'].map((n) => (): string => `att_${n}_${assignmentId}_mix`);

const artifacts: [string, object][] = [
  ['Q2', { slot: 'Q2', orderedCardIds: ['K1', 'K2', 'K3', 'K4'] }],
  ['Q3', { slot: 'Q3', judgmentOptionId: 'O1', tradeOffId: 'D1', reasonId: 'R1' }],
  ['Q4', { slot: 'Q4', placements: [{ slotId: 'shown', cardId: 'C1' }, { slotId: 'missing', cardId: 'C3' }, { slotId: 'needed', cardId: 'C5' }] }],
  ['Q5', { slot: 'Q5', answers: [{ starterId: 's1', text: 'they need skills' }, { starterId: 's2', text: 'steady income' }, { starterId: 's3', text: 'better living conditions' }] }],
];

async function answerQ1(client: Client, attempt: string, answerIndex: number, cardIndex: number, finalAnswer: number, finalCard: number) {
  const task = StudentTaskDTO.parse(await (await client.get(`/attempts/${attempt}/tasks/Q1`)).json()) as Extract<StudentTaskDTO, { slot: 'Q1' }>;
  const artifact = (i: number, j: number) => ({ slot: 'Q1', answerId: task.answers[i]!.id, evidenceId: task.evidence[j]!.id });
  await client.post(`/attempts/${attempt}/tasks/Q1/lock`, { artifact: artifact(answerIndex, cardIndex), initialConfidence: 7, secondsOnTask: 40, answerChanges: [{ at: 12, change: 'B' }, { at: 31, change: 'Card C' }] });
  await client.post(`/attempts/${attempt}/tasks/Q1/submit`, { choice: 'REVISE', finalArtifact: artifact(finalAnswer, finalCard), finalConfidence: 8, secondsToFirstChange: 9, answerChanges: [{ at: 50, change: 'A' }] });
}

beforeAll(async () => {
  h = await harness({ participantType: 'judge', researchEnabled: true }, {}, { runJobs: ['GENERATE', 'RERUN'] });
  a = await h.client();
  ({ assignmentId } = await seedAssigned(h, a));
  attemptId = AttemptDTO.parse(await (await a.post(`/assignments/${assignmentId}/attempts`)).json()).attemptId;
  await answerQ1(a, attemptId, 1, 2, 0, 0);
  copyId = `${assignmentId}_copy`;
  await h.live.db.doc(`assignments/${copyId}`).set((await h.live.db.doc(`assignments/${assignmentId}`).get()).data()!);
  copyAttemptId = AttemptDTO.parse(await (await a.post(`/assignments/${copyId}/attempts`)).json()).attemptId;
  await h.live.db.doc(`assignments/${emptyId()}`).set((await h.live.db.doc(`assignments/${assignmentId}`).get()).data()!);
  await seedMistakes();
}, 240_000);

/**
 * Four hand-made attempts on a copied assignment. Answer index 1 is a wrong statement; answer 0 is the
 * correct one, and its evidence card at `weakCard` is not a full match.
 * A and B end on a wrong statement, C ends on the wrong card, D goes wrong then right.
 */
async function seedMistakes(): Promise<void> {
  const db = h.live.db;
  const assignment = (await db.doc(`assignments/${assignmentId}`).get()).data()!;
  await db.doc(`assignments/${mixId()}`).set(assignment);
  const attempt = (await db.doc(`attempts/${attemptId}`).get()).data()!;
  const base = (await db.doc(`attempts/${attemptId}/tasks/Q1`).get()).data()!;
  const delivery = (await db.doc(`attempts/${attemptId}/tasks/Q1/deliveries/${base.deliveryId as string}`).get()).data()!;

  const task = StudentTaskDTO.parse(await (await a.get(`/attempts/${attemptId}/tasks/Q1`)).json()) as Extract<StudentTaskDTO, { slot: 'Q1' }>;
  const release = decodeNested((await db.doc(`lessons/${assignment.lessonId as string}/taskReleases/${assignment.releaseIds.Q1 as string}`).get()).data()!);
  const pairs = release.teacherContent.pairs as { answerOptionId: string; generatedEId: string; pairAlignment: string }[];
  const weakCard = task.evidence.findIndex((e) => pairs.some((p) => p.answerOptionId === release.answerIdMap[task.answers[0]!.id] && p.generatedEId === release.evidenceIdMap[e.id] && relationBucket(p.pairAlignment) !== 'full'));
  expect(weakCard).toBeGreaterThanOrEqual(0);

  const art = (i: number, j: number) => ({ slot: 'Q1', answerId: task.answers[i]!.id, evidenceId: task.evidence[j]!.id });
  const plans: [string, number, ReturnType<typeof art>, ReturnType<typeof art>][] = [
    ['fakeA', 2000, art(1, 2), art(1, 2)],
    ['fakeB', 0, art(1, 2), art(1, 2)],
    ['fakeC', 1000, art(0, weakCard), art(0, weakCard)],
    ['fakeD', 3000, art(1, 2), art(0, 0)],
  ];
  const start = Date.now();
  for (const [name, offset, initialArtifact, finalArtifact] of plans) {
    const id = `att_${name}_${assignmentId}_mix`;
    await db.doc(`attempts/${id}`).set({ ...attempt, assignmentId: mixId(), studentId: name, status: 'IN_PROGRESS', submittedCount: 1, startedAt: Timestamp.fromMillis(start + offset) });
    await db.doc(`attempts/${id}/tasks/Q1`).set({ ...base, initialArtifact, finalArtifact });
    await db.doc(`attempts/${id}/tasks/Q1/deliveries/${base.deliveryId as string}`).set(delivery);
  }

  // One attempt with two submitted tasks, on its own assignment so the mistake counts above stay exact.
  const q2 = { slot: 'Q2', orderedCardIds: ['K1', 'K2', 'K3', 'K4'] };
  await db.doc(`assignments/${traceId()}`).set(assignment);
  await db.doc(`attempts/${traceAttemptId()}`).set({ ...attempt, assignmentId: traceId(), studentId: 'fakeE', status: 'IN_PROGRESS', submittedCount: 2, startedAt: Timestamp.now() });
  await db.doc(`attempts/${traceAttemptId()}/tasks/Q1`).set({ ...base, initialArtifact: art(1, 2), finalArtifact: art(0, 0) });
  await db.doc(`attempts/${traceAttemptId()}/tasks/Q1/deliveries/${base.deliveryId as string}`).set(delivery);
  await db.doc(`attempts/${traceAttemptId()}/tasks/Q2`).set({ ...base, initialArtifact: q2, finalArtifact: q2 });
  await db.doc(`attempts/${traceAttemptId()}/tasks/Q2/deliveries/${base.deliveryId as string}`).set(delivery);
}

afterAll(async () => {
  await h.live.db.doc(`assignments/${copyId}`).delete();
  await h.live.db.doc(`assignments/${mixId()}`).delete();
  await h.live.db.doc(`assignments/${emptyId()}`).delete();
  await h.live.db.doc(`assignments/${traceId()}`).delete();
  await h.live.db.recursiveDelete(h.live.db.doc(`attempts/${traceAttemptId()}`));
  await Promise.all(fakeAttempts.map((id) => h.live.db.recursiveDelete(h.live.db.doc(`attempts/${id()}`))));
  await Promise.all(['Q1', 'Q2', 'Q3', 'Q4', 'Q5'].map((slot) => h.live.db.doc(`researchRows/${researchRowId(copyAttemptId, slot, 1)}`).delete()));
  await h.live.db.doc(`participants/${a.session.uid}`).delete();
  await h.close();
});

describe('T14 tracking', () => {
  const tracking = async () => {
    const raw = await (await a.get(`/assignments/${assignmentId}/tracking`)).json();
    return { raw, body: ClassTrackingDTO.parse(raw) };
  };

  it('D02 tracking has no learning-gain field and passes the teacher scan', async () => {
    const { raw } = await tracking();
    expect(JSON.stringify(raw)).not.toMatch(/learningGain|gain/i);
    expect(findRestrictedKeys(raw, 'teacher')).toEqual([]);
  });

  it('counts and participants', async () => {
    const { body } = await tracking();
    expect(body.counts).toEqual({ started: 1, complete: 0 });
    expect(body.participants[0]).toMatchObject({ attemptId, status: 'IN_PROGRESS', submittedCount: 1, reviseCount: 1, keepCount: 0, isSimulated: false });
  });

  it('a person with no consent has no code', async () => {
    const { body } = await tracking();
    expect(body.participants[0]).not.toHaveProperty('participantCode');
  });

  it('perTask carries keep, revise, average confidence and delivered prompts', async () => {
    const { body } = await tracking();
    const q1 = body.perTask.find((t) => t.slot === 'Q1')!;
    expect(q1).toMatchObject({ submitted: 1, revise: 1, keep: 0, avgConfidenceBefore: 7, avgConfidenceAfter: 8 });
    expect(q1.deliveredChallenges).toEqual([{ label: 'TN1', message: expect.any(String), count: 1, revised: 1 }]);
  });

  it('relation distribution counts only submitted attempts and states the denominator', async () => {
    const { body } = await tracking();
    expect(body.q1Relations).toMatchObject({ releaseLabel: 'r3', denominator: 1, after: { full: 1 } });
    expect(body.q1Relations.before.contradicts).toBe(1);
  });

  it('another workspace gets 404', async () => {
    const b = await h.client();
    expect((await b.get(`/assignments/${assignmentId}/tracking`)).status).toBe(404);
  });

  it('tracking gives an outcome only for submitted tasks (Review Focus 1)', async () => {
    const { body: t } = await tracking();
    const me = t.participants.find((p) => p.attemptId === attemptId)!;
    expect(Object.keys(me.outcomes)).toEqual(['Q1']);
    expect(me.outcomes.Q1).toBe('WRONG_RIGHT');
    expect(me.confidences).toEqual({ Q1: 8 });
    expect(me.endedWrongCount).toBe(0);
    expect(me.needsFollowUp).toBe(false);
    expect(me.flag).toBeUndefined();
    expect(me.displayNumber).toBe(1);
    expect(Object.values(t.outcomeTotals).reduce((sum, n) => sum + n, 0)).toBe(t.perTask.reduce((sum, p) => sum + p.submitted, 0));
    expect(t.rightAtEndBySlot).toEqual({ Q1: 1, Q2: 0, Q3: 0, Q4: 0, Q5: 0 });
    expect(t.mistakes).toEqual([]);
  });

  it('an assignment with no attempts returns empty totals (Review Focus 3)', async () => {
    const t = ClassTrackingDTO.parse(await (await a.get(`/assignments/${emptyId()}/tracking`)).json());
    expect(t.participants).toEqual([]);
    expect(t.mistakes).toEqual([]);
    expect(t.outcomeTotals).toEqual({ RIGHT_RIGHT: 0, WRONG_RIGHT: 0, RIGHT_WRONG: 0, WRONG_WRONG: 0 });
    expect(t.rightAtEndBySlot).toEqual({ Q1: 0, Q2: 0, Q3: 0, Q4: 0, Q5: 0 });
  });

  it('mistake groups are sorted by size, then slot, then key (Review Focus 4)', async () => {
    const t = ClassTrackingDTO.parse(await (await a.get(`/assignments/${mixId()}/tracking`)).json());
    expect(t.mistakes).toHaveLength(2);
    expect(t.mistakes[0]).toMatchObject({ slot: 'Q1', reasonKey: 'q1.wrongStatement' });
    expect([...t.mistakes[0]!.attemptIds].sort()).toEqual([fakeAttempts[0]!(), fakeAttempts[1]!()].sort());
    expect(t.mistakes[1]!.slot).toBe('Q1');
    expect(t.mistakes[1]!.reasonKey).toMatch(/^q1\.(partial|contradicts|irrelevant)$/);
    expect(t.mistakes[1]!.attemptIds).toEqual([fakeAttempts[2]!()]);
    expect(t.outcomeTotals).toEqual({ RIGHT_RIGHT: 0, WRONG_RIGHT: 1, RIGHT_WRONG: 0, WRONG_WRONG: 3 });
    expect(t.rightAtEndBySlot.Q1).toBe(1);
  });

  it('display numbers follow start time, then id', async () => {
    const t = ClassTrackingDTO.parse(await (await a.get(`/assignments/${mixId()}/tracking`)).json());
    const numberOf = (i: number) => t.participants.find((p) => p.attemptId === fakeAttempts[i]!())!.displayNumber;
    expect([numberOf(1), numberOf(2), numberOf(0), numberOf(3)]).toEqual([1, 2, 3, 4]);
  });
});

describe('T15 trace', () => {
  it('trace shows student letter with authoring label, changes and the prompt', async () => {
    const raw = await (await a.get(`/attempts/${attemptId}/trace/Q1`)).json();
    const trace = TraceDTO.parse(raw);
    expect(trace.before.answer).toMatchObject({ letter: 'B', authoringLabel: 'A2' });
    expect(trace.before.evidence).toMatchObject({ letter: 'Card C', authoringLabel: 'E3' });
    expect(trace.after.answer).toMatchObject({ letter: 'A', changed: true });
    expect(trace.challenge).toMatchObject({ label: 'TN1', studentChoice: 'REVISE' });
    expect(trace.slotChips[0]).toEqual({ slot: 'Q1', choice: 'REVISE', outcome: 'WRONG_RIGHT' });
    expect(trace.slotChips[1]).toEqual({ slot: 'Q2', choice: null, outcome: null });
    expect(findRestrictedKeys(raw, 'teacher')).toEqual([]);
  });

  it('trace carries the outcome and both verdicts', async () => {
    const tr = TraceDTO.parse(await (await a.get(`/attempts/${attemptId}/trace/Q1`)).json());
    expect(tr.outcome).toBe(outcomeOf(tr.initialVerdict, tr.finalVerdict));
    expect(tr.outcome).toBe('WRONG_RIGHT');
    expect(tr.initialVerdict).toEqual({ right: false, reasonKey: 'q1.wrongStatement' });
    expect(tr.finalVerdict).toEqual({ right: true, reasonKey: 'q1.full' });
    expect(tr.slotChips.filter((c) => c.outcome !== null).map((c) => c.slot)).toEqual(['Q1']);
  });

  it('slot chips carry the outcome of every submitted slot, not only the one requested', async () => {
    const q1 = TraceDTO.parse(await (await a.get(`/attempts/${traceAttemptId()}/trace/Q1`)).json());
    const q2 = TraceDTO.parse(await (await a.get(`/attempts/${traceAttemptId()}/trace/Q2`)).json());
    expect(q1.slotChips.map((c) => c.outcome)).toEqual(['WRONG_RIGHT', q2.outcome, null, null, null]);
    expect(q2.slotChips.map((c) => c.outcome)).toEqual(['WRONG_RIGHT', q2.outcome, null, null, null]);
    expect(q2.outcome).toMatch(/^(RIGHT_RIGHT|WRONG_WRONG)$/);
  });

  it('a trace in another workspace is 404', async () => {
    const b = await h.client();
    expect((await b.get(`/attempts/${attemptId}/trace/Q1`)).status).toBe(404);
  });
});

describe('research row IDs', () => {
  it('keep each run apart and carry no session ID', () => {
    const first = researchRowId('att_uid123_asg', 'Q1', 1);
    expect(first).not.toBe(researchRowId('att_uid123_asg', 'Q1', 2));
    expect(first).not.toContain('uid123');
  });
});

describe('me and consent', () => {
  it('new session has consentRequired true and the demo menu', async () => {
    const me = MeDTO.parse(await (await a.get('/me')).json());
    expect(me).toMatchObject({ uid: a.session.uid, consentRequired: true, researchEnabled: true, demoMenu: true, role: 'demo', currentConsentVersion: '2026-11-v1' });
  });

  it('PATCH /me saves uiLocale on the workspace and rejects other values', async () => {
    const response = await a.patch('/me', { uiLocale: 'vi' });
    expect(MeDTO.parse(await response.json()).uiLocale).toBe('vi');
    expect((await a.patch('/me', { uiLocale: 'fr' })).status).toBe(400);
    await a.patch('/me', { uiLocale: 'en' });
  });

  it('submit with no participant record writes no row', async () => {
    const rows = await h.live.db.collection('researchRows').where('attemptId', '==', attemptId).get();
    expect(rows.empty).toBe(true);
  });

  it('a stale consent version is 400', async () => {
    expect((await a.post('/me/consent', { consentVersion: 'old', choice: 'AGREED' })).status).toBe(400);
  });

  it('agreeing issues a code and clears consentRequired', async () => {
    const result = ConsentResultDTO.parse(await (await a.post('/me/consent', { consentVersion: '2026-11-v1', choice: 'AGREED' })).json());
    expect(result.participantCode).toMatch(/^P-[A-Z0-9]{4}$/);
    expect(MeDTO.parse(await (await a.get('/me')).json())).toMatchObject({ consentRequired: false, participantCode: result.participantCode });
  });

  it('a different choice on the same version is 409', async () => {
    expect((await a.post('/me/consent', { consentVersion: '2026-11-v1', choice: 'DECLINED' })).status).toBe(409);
  });

  it('agreed submit writes one row with every column and no name', async () => {
    const before = await (await h.live.db.doc(`attempts/${copyAttemptId}`).get()).data();
    expect(before).toBeTruthy();
    const fresh = `${copyAttemptId}`;
    await answerQ1(a, fresh, 1, 2, 0, 0);
    const doc = (await h.live.db.doc(`researchRows/${researchRowId(fresh, 'Q1', 1)}`).get()).data()!;
    expect(doc).toMatchObject({ participant_type: 'judge', is_simulated: false, task: 'Q1', first_answer: 'B', first_evidence: 'C', first_relation: 'contradicts', final_answer: 'A', final_relation: 'full', first_confidence: 7, final_confidence: 8, confidence_change: 1, seconds_to_first_change: 9, seconds_to_lock: 40, answer_changes: '0:12 B; 0:31 Card C; 0:50 A', choice: 'REVISE', changed: 'answer, evidence', prompt_label: 'TN1', prompt_mode: 'NORMAL', run_number: 1, consent_version: '2026-11-v1', exportedAt: null });
    expect(JSON.stringify(doc)).not.toMatch(/Ms\. Lan|@/);
    expect(doc.started_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(doc.started_at < doc.locked_at).toBe(true);
    expect(doc.material_hash).toHaveLength(12);
  });

  it('export is enqueued after the submit', async () => {
    expect(h.enqueued).toContainEqual(expect.objectContaining({ type: 'EXPORT_ROW', targetIds: [researchRowId(copyAttemptId, 'Q1', 1)] }));
  });

  it('Q5 row carries the full text', async () => {
    for (const [slot, artifact] of artifacts) {
      await a.post(`/attempts/${copyAttemptId}/tasks/${slot}/lock`, { artifact, initialConfidence: 6 });
      await a.post(`/attempts/${copyAttemptId}/tasks/${slot}/submit`, { choice: 'KEEP', finalArtifact: artifact, finalConfidence: 6 });
    }
    const q2 = TraceDTO.parse(await (await a.get(`/attempts/${copyAttemptId}/trace/Q2`)).json());
    expect(q2.assignmentId).toBe(copyId);
    expect(q2.before.evidence).toBeUndefined();
    expect(q2.before.answer.text).not.toBe('');
    expect(q2.after.answer).toMatchObject({ letter: '', changed: false });
    const q4 = TraceDTO.parse(await (await a.get(`/attempts/${copyAttemptId}/trace/Q4`)).json());
    expect(q4.before.answer.text).not.toBe('');
    expect(q4.before.answer.text).not.toMatch(/\[|\]/);
    const last = StudentTaskDTO.parse(await (await a.get(`/attempts/${copyAttemptId}/tasks/Q5`)).json());
    expect(last.submittedSlots).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'Q5']);
    const doc = (await h.live.db.doc(`researchRows/${researchRowId(copyAttemptId, 'Q5', 1)}`).get()).data()!;
    expect(doc.first_answer).toContain('steady income');
    expect(doc.first_answer).toContain('better living conditions');
    expect(doc.first_evidence).toBeNull();
  });

  it('a restart after a finished attempt starts clean, keeps the rows and counts as run 2', async () => {
    const attempt = AttemptDTO.parse(await (await a.post(`/assignments/${copyId}/attempts/restart`)).json());
    expect(attempt).toMatchObject({ attemptId: copyAttemptId, status: 'NOT_STARTED' });
    expect(attempt.slots.every((s) => s.phase === 'REASON')).toBe(true);

    await answerQ1(a, copyAttemptId, 0, 0, 0, 0);
    expect((await h.live.db.doc(`researchRows/${researchRowId(copyAttemptId, 'Q1', 1)}`).get()).exists).toBe(true);
    const second = (await h.live.db.doc(`researchRows/${researchRowId(copyAttemptId, 'Q1', 2)}`).get()).data()!;
    expect(second.run_number).toBe(2);
  });

  it('a finished run stays readable by its student and is listed, but not in class tracking', async () => {
    const recorded = `${copyAttemptId}_run1`;
    const feedback = await a.get(`/attempts/${recorded}/feedback`);
    expect(feedback.status).toBe(200);

    const { runs } = RecordedRunsDTO.parse(await (await a.get('/me/assignments/runs')).json());
    expect(runs.find((r) => r.attemptId === recorded)).toMatchObject({ run: 1 });

    const tracking = ClassTrackingDTO.parse(await (await a.get(`/assignments/${copyId}/tracking`)).json());
    expect(JSON.stringify(tracking)).not.toContain(recorded);
  });

  it('a restart does not clear an unfinished attempt', async () => {
    const attempt = AttemptDTO.parse(await (await a.post(`/assignments/${copyId}/attempts/restart`)).json());
    expect(attempt.status).toBe('IN_PROGRESS');
    expect(attempt.slots[0]!.phase).toBe('SUBMITTED');
  });

  it('a reset clears an unfinished run, keeps its rows and files nothing', async () => {
    const before = RecordedRunsDTO.parse(await (await a.get('/me/assignments/runs')).json()).runs.length;
    const attempt = AttemptDTO.parse(await (await a.post(`/attempts/${copyAttemptId}/reset`)).json());
    expect(attempt).toMatchObject({ attemptId: copyAttemptId, status: 'NOT_STARTED' });
    expect(attempt.slots.every((s) => s.phase === 'REASON')).toBe(true);

    expect((await h.live.db.doc(`researchRows/${researchRowId(copyAttemptId, 'Q1', 2)}`).get()).exists).toBe(true);
    expect(RecordedRunsDTO.parse(await (await a.get('/me/assignments/runs')).json()).runs).toHaveLength(before);
  });

  it('a filed run cannot be reset', async () => {
    expect((await a.post(`/attempts/${copyAttemptId}_run1/reset`)).status).toBe(404);
  });
});
