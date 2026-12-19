import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AttemptDTO, StudentChallengeDTO, StudentFeedbackDTO, StudentTaskDTO, SubmitResultDTO, findRestrictedKeys } from '@logina/contracts';
import { decodeNested, encodeNested } from '@logina/db';
import { loadFixture, outcomeOf, studentTexts, type DraftFixture } from '@logina/domain';
import { harness, seedAssigned, type Client, type Harness } from './helpers.js';

let h: Harness;
let a: Client;
let assignmentId: string;
let n = 0;

/** A fresh attempt each time: the same assignment, a new student key is not available, so a new revision. */
async function freshAttempt(): Promise<string> {
  n += 1;
  const copy = `${assignmentId}_c${n}`;
  const source = (await h.live.db.doc(`assignments/${assignmentId}`).get()).data()!;
  await h.live.db.doc(`assignments/${copy}`).set(source);
  const attempt = AttemptDTO.parse(await (await a.post(`/assignments/${copy}/attempts`)).json());
  return attempt.attemptId;
}

const task = async (attemptId: string, slot = 'Q1') => StudentTaskDTO.parse(await (await a.get(`/attempts/${attemptId}/tasks/${slot}`)).json());
const q1Options = async (attemptId: string) => {
  const t = (await task(attemptId)) as Extract<StudentTaskDTO, { slot: 'Q1' }>;
  return { answers: t.answers.map((x) => x.id), evidence: t.evidence.map((x) => x.id) };
};
const q1 = (answerId: string, evidenceId: string) => ({ slot: 'Q1', answerId, evidenceId });
const lock = (attemptId: string, artifact: object, slot = 'Q1', key?: string) =>
  a.post(`/attempts/${attemptId}/tasks/${slot}/lock`, { artifact, initialConfidence: 7 }, key);
const submit = (attemptId: string, choice: string, finalArtifact: object, slot = 'Q1') =>
  a.post(`/attempts/${attemptId}/tasks/${slot}/submit`, { choice, finalArtifact, finalConfidence: 8 });

const inVietnamese = async <T>(work: () => Promise<T>): Promise<T> => {
  await a.patch('/me', { uiLocale: 'vi' });
  try {
    return await work();
  } finally {
    await a.patch('/me', { uiLocale: 'en' });
  }
};

const artifacts: Record<string, object> = {
  Q2: { slot: 'Q2', orderedCardIds: ['K1', 'K2', 'K3', 'K4'] },
  Q3: { slot: 'Q3', judgmentOptionId: 'O1', tradeOffId: 'D1', reasonId: 'R1' },
  Q4: { slot: 'Q4', placements: [{ slotId: 'shown', cardId: 'C1' }, { slotId: 'missing', cardId: 'C3' }, { slotId: 'needed', cardId: 'C5' }] },
  Q5: { slot: 'Q5', answers: [{ starterId: 's1', text: 'they need skills' }, { starterId: 's2', text: 'steady income' }, { starterId: 's3', text: 'better living conditions' }] },
};

beforeAll(async () => {
  h = await harness({}, {}, { runJobs: ['GENERATE', 'RERUN'] });
  a = await h.client();
  ({ assignmentId } = await seedAssigned(h, a));
}, 240_000);

afterAll(async () => {
  const copies = await h.live.db.collection('assignments').where('schoolId', '==', a.workspace.schoolId).get();
  await Promise.all(copies.docs.map((doc) => doc.ref.delete()));
  await h.close();
});

describe('switching language on the sample lesson', () => {
  const stem = (loadFixture('q1-v4', 'vi') as DraftFixture).questionStem;

  it('the lock reply comes in the student language, the same as asking for the prompt again', async () => {
    const attemptId = await freshAttempt();
    const { answers, evidence } = (await task(attemptId)) as Extract<StudentTaskDTO, { slot: 'Q1' }>;
    const { reply, asked } = await inVietnamese(async () => {
      const locked = await (await lock(attemptId, q1(answers[0]!.id, evidence[0]!.id))).json();
      return { reply: StudentChallengeDTO.parse(locked), asked: await (await a.get(`/attempts/${attemptId}/tasks/Q1/challenge`)).json() };
    });
    const english = StudentChallengeDTO.parse(await (await a.get(`/attempts/${attemptId}/tasks/Q1/challenge`)).json());
    expect(reply).toEqual(asked);
    expect(reply.message).not.toBe(english.message);
  });

  it('questions, options and cards change, and every ID and the order stay the same', async () => {
    const attemptId = await freshAttempt();
    const before = (await task(attemptId)) as Extract<StudentTaskDTO, { slot: 'Q1' }>;
    const after = (await inVietnamese(() => task(attemptId))) as Extract<StudentTaskDTO, { slot: 'Q1' }>;
    expect(after.stem).toBe(stem);
    expect(after.answers.map((x) => x.id)).toEqual(before.answers.map((x) => x.id));
    expect(after.evidence.map((x) => x.id)).toEqual(before.evidence.map((x) => x.id));
    expect(after.answers[0]?.text).not.toBe(before.answers[0]?.text);
  });

  it('the locked answer and its prompt follow the language too', async () => {
    const attemptId = await freshAttempt();
    const { answers, evidence } = await q1Options(attemptId);
    await lock(attemptId, q1(answers[0]!, evidence[0]!));
    const en = StudentChallengeDTO.parse(await (await a.get(`/attempts/${attemptId}/tasks/Q1/challenge`)).json());
    const vi = StudentChallengeDTO.parse(await inVietnamese(async () => (await a.get(`/attempts/${attemptId}/tasks/Q1/challenge`)).json()));
    expect(vi.deliveryId).toBe(en.deliveryId);
    expect(vi.message).not.toBe(en.message);
    expect(vi.lockedSummary.answerText).not.toBe(en.lockedSummary.answerText);
  });

  it('wording a teacher changed stays as written', async () => {
    const attemptId = await freshAttempt();
    const { releaseIds, lessonId } = (await h.live.db.doc(`attempts/${attemptId}`).get()).data()!;
    const ref = h.live.db.doc(`lessons/${lessonId}/taskReleases/${releaseIds.Q1}`);
    const release = (await ref.get()).data()!;
    await ref.update({ 'publicContent.questionStem': 'A question the teacher rewrote' });
    const after = await inVietnamese(() => task(attemptId));
    await ref.update({ 'publicContent.questionStem': release.publicContent.questionStem });
    expect(after.stem).toBe('A question the teacher rewrote');
  });

  it('the assignment list shows the title in the chosen language', async () => {
    const lesson = h.live.db.doc(`lessons/${(await h.live.db.doc(`assignments/${assignmentId}`).get()).data()!.lessonId}`);
    const { title } = (await lesson.get()).data()!;
    await lesson.update({ title: 'Lesson 8: Labor and employment' });
    const { assignments } = await inVietnamese(async () => (await (await a.get('/me/assignments')).json()) as { assignments: { lessonTitle: string }[] });
    await lesson.update({ title });
    expect(assignments.map((x) => x.lessonTitle)).toContain('Bài 8: Lao động và việc làm');
  });
});

describe('attempts', () => {
  it('start attempt returns AttemptDTO with five slots', async () => {
    const attempt = AttemptDTO.parse(await (await a.post(`/assignments/${assignmentId}/attempts`)).json());
    expect(attempt.slots.map((s) => s.slot)).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'Q5']);
    expect(attempt.slots.every((s) => s.phase === 'REASON')).toBe(true);
  });

  it('start attempt twice returns the same attemptId', async () => {
    const first = AttemptDTO.parse(await (await a.post(`/assignments/${assignmentId}/attempts`)).json());
    const second = AttemptDTO.parse(await (await a.post(`/assignments/${assignmentId}/attempts`)).json());
    expect(second.attemptId).toBe(first.attemptId);
  });

  it('another session cannot open this attempt', async () => {
    const attemptId = await freshAttempt();
    const b = await h.client();
    expect((await b.get(`/attempts/${attemptId}/tasks/Q1`)).status).toBe(404);
  });
});

describe('Q1 lock and challenge', () => {
  it('SEC01 task DTO before lock has no labels and passes the student scan', async () => {
    const attemptId = await freshAttempt();
    const raw = await (await a.get(`/attempts/${attemptId}/tasks/Q1`)).json();
    expect(findRestrictedKeys(raw, 'student')).toEqual([]);
    const parsed = StudentTaskDTO.parse(raw);
    expect(parsed).not.toHaveProperty('initialArtifact');
    expect(JSON.stringify(raw)).not.toMatch(/"A[1-4]"|"E[1-4]"/);
  });

  it('Q05 evidence_id maps to generatedEId via release, source evidence ids rejected', async () => {
    const attemptId = await freshAttempt();
    const { answers } = await q1Options(attemptId);
    expect((await lock(attemptId, q1(answers[0]!, 'se1'))).status).toBe(400);
  });

  it('Q01 lock stores exactly one answer and one evidence, SEC02 one message', async () => {
    const attemptId = await freshAttempt();
    const { answers, evidence } = await q1Options(attemptId);
    const raw = await (await lock(attemptId, q1(answers[1]!, evidence[2]!))).json();
    const challenge = StudentChallengeDTO.parse(raw);
    expect(challenge.message).toContain('Compare the statement');
    expect(challenge.lockedSummary.confidence).toBe(7);
    expect(findRestrictedKeys(raw, 'student')).toEqual([]);
  });

  it('lock is idempotent and creates one delivery', async () => {
    const attemptId = await freshAttempt();
    const { answers, evidence } = await q1Options(attemptId);
    const first = StudentChallengeDTO.parse(await (await lock(attemptId, q1(answers[0]!, evidence[1]!))).json());
    const second = StudentChallengeDTO.parse(await (await lock(attemptId, q1(answers[0]!, evidence[1]!))).json());
    expect(second.deliveryId).toBe(first.deliveryId);
    expect((await h.live.db.collection(`attempts/${attemptId}/tasks/Q1/deliveries`).get()).size).toBe(1);
  });

  it('S04 reload after lock returns the same delivery', async () => {
    const attemptId = await freshAttempt();
    const { answers, evidence } = await q1Options(attemptId);
    const locked = StudentChallengeDTO.parse(await (await lock(attemptId, q1(answers[0]!, evidence[1]!))).json());
    const again = StudentChallengeDTO.parse(await (await a.get(`/attempts/${attemptId}/tasks/Q1/challenge`)).json());
    expect(again).toEqual(locked);
  });

  it('task DTO after lock carries initialArtifact with runtime IDs and initialConfidence', async () => {
    const attemptId = await freshAttempt();
    const { answers, evidence } = await q1Options(attemptId);
    await lock(attemptId, q1(answers[0]!, evidence[0]!));
    const raw = await (await a.get(`/attempts/${attemptId}/tasks/Q1`)).json();
    expect(StudentTaskDTO.parse(raw)).toMatchObject({ initialArtifact: { answerId: answers[0] }, initialConfidence: 7, phase: 'CHALLENGED' });
    expect(findRestrictedKeys(raw, 'student')).toEqual([]);
  });

  it('locked artifact cannot be changed by a later draft PUT', async () => {
    const attemptId = await freshAttempt();
    const { answers, evidence } = await q1Options(attemptId);
    await lock(attemptId, q1(answers[0]!, evidence[0]!));
    const response = await a.put(`/attempts/${attemptId}/tasks/Q1/draft`, { draftArtifact: { slot: 'Q1', answerId: answers[1] } });
    expect(response.status).toBe(409);
  });

  it('draft autosaves before lock', async () => {
    const attemptId = await freshAttempt();
    const { answers } = await q1Options(attemptId);
    expect((await a.put(`/attempts/${attemptId}/tasks/Q1/draft`, { draftArtifact: { slot: 'Q1', answerId: answers[1] } })).status).toBe(200);
    expect((await task(attemptId)).draftArtifact).toMatchObject({ answerId: answers[1] });
  });
});

describe('submit', () => {
  const lockedQ1 = async () => {
    const attemptId = await freshAttempt();
    const { answers, evidence } = await q1Options(attemptId);
    await lock(attemptId, q1(answers[1]!, evidence[2]!));
    return { attemptId, answers, evidence };
  };

  it('an old tab that sends confidence out of 100 still locks and submits, saved out of 10', async () => {
    const attemptId = await freshAttempt();
    const { answers, evidence } = await q1Options(attemptId);
    expect((await a.post(`/attempts/${attemptId}/tasks/Q1/lock`, { artifact: q1(answers[1]!, evidence[2]!), initialConfidence: 70 })).status).toBe(200);
    expect((await a.post(`/attempts/${attemptId}/tasks/Q1/submit`, { choice: 'REVISE', finalArtifact: q1(answers[0]!, evidence[0]!), finalConfidence: 80 })).status).toBe(200);
    expect((await h.live.db.doc(`attempts/${attemptId}/tasks/Q1`).get()).data()).toMatchObject({ initialConfidence: 7, finalConfidence: 8 });
  });

  it('a task locked on the old 0 to 100 scale still opens, submits and reads out of 10', async () => {
    const { attemptId, answers, evidence } = await lockedQ1();
    await h.live.db.doc(`attempts/${attemptId}/tasks/Q1`).update({ initialConfidence: 70 });
    const res = await a.get(`/attempts/${attemptId}/tasks/Q1`);
    expect(res.status).toBe(200);
    expect(StudentTaskDTO.parse(await res.json())).toMatchObject({ initialConfidence: 7 });
    const challenge = await a.get(`/attempts/${attemptId}/tasks/Q1/challenge`);
    expect(challenge.status).toBe(200);
    expect(StudentChallengeDTO.parse(await challenge.json()).lockedSummary.confidence).toBe(7);
    expect((await submit(attemptId, 'REVISE', q1(answers[0]!, evidence[0]!))).status).toBe(200);
    expect((await h.live.db.doc(`attempts/${attemptId}/tasks/Q1`).get()).data()).toMatchObject({ confidenceDelta: 1 });
  });

  it('submit returns SubmitResultDTO with recordedChoice and nextSlot', async () => {
    const { attemptId, answers, evidence } = await lockedQ1();
    const result = SubmitResultDTO.parse(await (await submit(attemptId, 'REVISE', q1(answers[0]!, evidence[0]!))).json());
    expect(result).toMatchObject({ recordedChoice: 'REVISE', nextSlot: 'Q2', attemptStatus: 'IN_PROGRESS' });
  });

  it('S01 revise answer and evidence is one REVISE, no second challenge', async () => {
    const { attemptId, answers, evidence } = await lockedQ1();
    await submit(attemptId, 'REVISE', q1(answers[0]!, evidence[0]!));
    const stored = (await h.live.db.doc(`attempts/${attemptId}/tasks/Q1`).get()).data();
    expect(stored).toMatchObject({ choice: 'REVISE', changedElements: ['answer', 'evidence'], phase: 'SUBMITTED' });
    expect((await h.live.db.collection(`attempts/${attemptId}/tasks/Q1/deliveries`).get()).size).toBe(1);
  });

  it('S6 revise with no change is stored as KEEP, S02 with delta stored', async () => {
    const { attemptId, answers, evidence } = await lockedQ1();
    const result = SubmitResultDTO.parse(await (await submit(attemptId, 'REVISE', q1(answers[1]!, evidence[2]!))).json());
    expect(result.recordedChoice).toBe('KEEP');
    expect((await h.live.db.doc(`attempts/${attemptId}/tasks/Q1`).get()).data()?.confidenceDelta).toBe(1);
  });

  it('a task submits once', async () => {
    const { attemptId, answers, evidence } = await lockedQ1();
    await submit(attemptId, 'KEEP', q1(answers[1]!, evidence[2]!));
    expect((await submit(attemptId, 'KEEP', q1(answers[1]!, evidence[2]!))).status).toBe(409);
  });

  it('confidence must be an integer between 0 and 10', async () => {
    const attemptId = await freshAttempt();
    const { answers, evidence } = await q1Options(attemptId);
    for (const initialConfidence of [7.5, 101, -1]) {
      expect((await a.post(`/attempts/${attemptId}/tasks/Q1/lock`, { artifact: q1(answers[0]!, evidence[0]!), initialConfidence })).status).toBe(400);
    }
  });

  it('D01 feedback unavailable at 4/5, available at 5/5, SEC03 passes the student scan', async () => {
    const { attemptId, answers, evidence } = await lockedQ1();
    expect(findRestrictedKeys(await (await a.get(`/attempts/${attemptId}/tasks/Q1`)).json(), 'student')).toEqual([]);
    await submit(attemptId, 'REVISE', q1(answers[0]!, evidence[0]!));
    for (const slot of ['Q2', 'Q3', 'Q4']) {
      await lock(attemptId, artifacts[slot]!, slot);
      await submit(attemptId, 'KEEP', artifacts[slot]!, slot);
    }
    expect((await a.get(`/attempts/${attemptId}/feedback`)).status).toBe(409);
    await lock(attemptId, artifacts.Q5!, 'Q5');
    const last = SubmitResultDTO.parse(await (await submit(attemptId, 'KEEP', artifacts.Q5!, 'Q5')).json());
    expect(last.attemptStatus).toBe('COMPLETE');
    const raw = await (await a.get(`/attempts/${attemptId}/feedback`)).json();
    const feedback = (raw as unknown[]).map((row) => StudentFeedbackDTO.parse(row));
    expect(feedback).toHaveLength(5);
    expect(feedback[0]).toMatchObject({ initial: { label: 'B, Card C' }, final: { label: 'A, Card A' }, confidenceBefore: 7, confidenceAfter: 8 });
    expect(feedback[0]).toMatchObject({ outcome: 'WRONG_RIGHT', initialVerdict: { right: false }, finalVerdict: { right: true } });
    for (const row of feedback) {
      expect(row.outcome).toBe(outcomeOf(row.initialVerdict, row.finalVerdict));
    }
    expect(findRestrictedKeys(raw, 'student')).toEqual([]);
  });
});

describe('Assign', () => {
  it('two Assign requests at once with the same key create one assignment, and both get it', async () => {
    const { lessonId } = (await h.live.db.doc(`assignments/${assignmentId}`).get()).data()!;
    const count = async () => (await h.live.db.collection('assignments').where('schoolId', '==', a.workspace.schoolId).where('lessonId', '==', lessonId).get()).size;
    const before = await count();
    const { version } = (await h.live.db.doc(`lessons/${lessonId}`).get()).data()!;
    const key = randomUUID();
    const send = () => a.post(`/lessons/${lessonId}/assignments`, { classId: a.workspace.classId, baseVersion: version }, key);
    const [one, two] = await Promise.all([send(), send()]);
    expect([one.status, two.status]).toEqual([200, 200]);
    expect(((await two.json()) as { assignmentId: string }).assignmentId).toBe(((await one.json()) as { assignmentId: string }).assignmentId);
    expect(await count()).toBe(before + 1);
  });
});

describe('Q5 is graded in the language the student reads', () => {
  it('a Vietnamese student on the sample lesson is right with the Vietnamese keywords', async () => {
    const attemptId = await freshAttempt();
    const vi = { slot: 'Q5', answers: [{ starterId: 's1', text: 'thiếu kĩ năng và tay nghề' }, { starterId: 's2', text: 'thu nhập cao hơn' }, { starterId: 's3', text: 'điều kiện sống' }] };
    const rows = await inVietnamese(async () => {
      const { answers, evidence } = await q1Options(attemptId);
      await lock(attemptId, q1(answers[0]!, evidence[0]!));
      await submit(attemptId, 'KEEP', q1(answers[0]!, evidence[0]!));
      for (const slot of ['Q2', 'Q3', 'Q4']) {
        await lock(attemptId, artifacts[slot]!, slot);
        await submit(attemptId, 'KEEP', artifacts[slot]!, slot);
      }
      await lock(attemptId, vi, 'Q5');
      await submit(attemptId, 'KEEP', vi, 'Q5');
      return (await (await a.get(`/attempts/${attemptId}/feedback`)).json()) as StudentFeedbackDTO[];
    });
    expect(rows.find((row) => row.slot === 'Q5')).toMatchObject({ initialVerdict: { right: true }, finalVerdict: { right: true } });
  });
});

describe('prompts for Q2 to Q5', () => {
  it.each(['Q2', 'Q3', 'Q4', 'Q5'])('%s lock delivers one prompt', async (slot) => {
    const attemptId = await freshAttempt();
    const raw = await (await lock(attemptId, artifacts[slot]!, slot, randomUUID())).json();
    expect(StudentChallengeDTO.parse(raw).message.length).toBeGreaterThan(5);
  });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

describe('lesson material with the tasks and "See why"', () => {
  const SERVER_ONLY = ['acceptedOrders', 'supportedReasons', 'slotFits', 'keywordPartitions'];
  const SLOTS = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'];
  const raw = async (attemptId: string, slot: string) => (await a.get(`/attempts/${attemptId}/tasks/${slot}`)).json() as Promise<Loose>;

  /** Every string the new fields carry, so a language check covers all of them. */
  const materialTexts = (slot: string, body: Loose): string[] => {
    if (slot === 'Q1') return [body.material.table.caption, ...body.material.table.columns, ...body.material.table.rows.map((r: Loose) => r.label)];
    if (slot === 'Q2') return body.cards.flatMap((c: Loose) => [c.sourceLine, c.keyPhrase, c.ask]);
    if (slot === 'Q3') return body.options.flatMap((o: Loose) => o.gains);
    if (slot === 'Q4') return body.checks.flatMap((c: Loose) => [c.text, c.note]);
    return body.facts.map((f: Loose) => f.text);
  };

  const known = new Set((['q1-v3', 'q1-v4', 'q2', 'q3', 'q4-v3', 'q4-v4', 'q5'] as const).flatMap((name) => studentTexts(loadFixture(name, 'vi') as DraftFixture)));

  async function finished(): Promise<string> {
    const attemptId = await freshAttempt();
    const { answers, evidence } = await q1Options(attemptId);
    await lock(attemptId, q1(answers[0]!, evidence[0]!));
    await submit(attemptId, 'KEEP', q1(answers[0]!, evidence[0]!));
    for (const slot of ['Q2', 'Q3', 'Q4', 'Q5']) {
      await lock(attemptId, artifacts[slot]!, slot);
      await submit(attemptId, 'KEEP', artifacts[slot]!, slot);
    }
    return attemptId;
  }

  it('the task routes carry the material and never a server-only key', async () => {
    const attemptId = await freshAttempt();
    const bodies: Loose = {};
    for (const slot of SLOTS) {
      const json = await raw(attemptId, slot);
      StudentTaskDTO.parse(json);
      for (const key of SERVER_ONLY) expect(JSON.stringify(json)).not.toContain(`"${key}"`);
      expect(findRestrictedKeys(json, 'student')).toEqual([]);
      bodies[slot] = json.taskBody;
    }
    expect(bodies.Q1.material.table.rows).toHaveLength(3);
    expect(bodies.Q2.cards.every((c: Loose) => typeof c.sourceLine === 'string')).toBe(true);
    expect(bodies.Q3.options.every((o: Loose) => o.gains.length >= 1)).toBe(true);
    expect(bodies.Q4.checks).toHaveLength(6);
    expect(bodies.Q5.facts).toHaveLength(6);
  });

  it('Q4 checks are shuffled once per release, so two reads agree', async () => {
    const attemptId = await freshAttempt();
    const first = (await raw(attemptId, 'Q4')).taskBody.checks.map((c: Loose) => c.checkId);
    const second = (await raw(attemptId, 'Q4')).taskBody.checks.map((c: Loose) => c.checkId);
    expect(second).toEqual(first);
  });

  it('feedback rows carry the same public body as the task route', async () => {
    const attemptId = await finished();
    const rows = (await (await a.get(`/attempts/${attemptId}/feedback`)).json()) as Loose[];
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      StudentFeedbackDTO.parse(row);
      expect(row.taskBody).toEqual((await raw(attemptId, row.slot)).taskBody);
      expect(row.taskBody).toBeDefined();
      for (const key of SERVER_ONLY) expect(JSON.stringify(row)).not.toContain(`"${key}"`);
    }
    expect(findRestrictedKeys(rows, 'student')).toEqual([]);
  });

  it('in Vietnamese every new text is the Vietnamese wording and numbers and ids stay the same', async () => {
    const attemptId = await freshAttempt();
    for (const slot of SLOTS) {
      const en = (await raw(attemptId, slot)).taskBody;
      const vi = (await inVietnamese(() => raw(attemptId, slot))).taskBody;
      const viTexts = materialTexts(slot, vi);
      expect(viTexts.length).toBeGreaterThan(0);
      for (const text of viTexts) expect(known.has(text), `${slot}: ${text}`).toBe(true);
      expect(viTexts).not.toEqual(materialTexts(slot, en));
    }
    const q1en = (await raw(attemptId, 'Q1')).taskBody.material.table;
    const q1vi = (await inVietnamese(() => raw(attemptId, 'Q1'))).taskBody.material.table;
    expect(q1vi.rows.map((r: Loose) => r.values)).toEqual(q1en.rows.map((r: Loose) => r.values));
    expect(known.has(q1vi.sourceRef)).toBe(true);
    const q4en = (await raw(attemptId, 'Q4')).taskBody.checks;
    const q4vi = (await inVietnamese(() => raw(attemptId, 'Q4'))).taskBody.checks;
    expect(q4vi.map((c: Loose) => [c.checkId, c.inLesson])).toEqual(q4en.map((c: Loose) => [c.checkId, c.inLesson]));
  });

  it('a Q1 body with keys the student schema does not know still opens, on the task and on "See why"', async () => {
    const attemptId = await finished();
    const { releaseIds, lessonId } = (await h.live.db.doc(`attempts/${attemptId}`).get()).data()!;
    const ref = h.live.db.doc(`lessons/${lessonId}/taskReleases/${releaseIds.Q1}`);
    const release = (await ref.get()).data()!;
    const content = decodeNested(release.publicContent);
    const { material } = content.taskBody;
    expect(material).toBeDefined();
    try {
      for (const taskBody of [{ junk: 1 }, { material, junk: 1 }]) {
        await ref.update({ publicContent: encodeNested({ ...content, taskBody }) });
        const res = await a.get(`/attempts/${attemptId}/tasks/Q1`);
        expect(res.status).toBe(200);
        const expected = 'material' in taskBody ? { material } : undefined;
        expect(((await res.json()) as Loose).taskBody).toEqual(expected);
        const feedback = await a.get(`/attempts/${attemptId}/feedback`);
        expect(feedback.status).toBe(200);
        expect(((await feedback.json()) as Loose[]).find((r) => r.slot === 'Q1')!.taskBody).toEqual(expected);
      }
    } finally {
      await ref.set(release);
    }
  });

  it('a release written before the material existed still opens, with no body on Q1', async () => {
    const attemptId = await finished();
    const { releaseIds, lessonId } = (await h.live.db.doc(`attempts/${attemptId}`).get()).data()!;
    const saved: Record<string, FirebaseFirestore.DocumentData> = {};
    try {
      for (const slot of SLOTS) {
        const ref = h.live.db.doc(`lessons/${lessonId}/taskReleases/${releaseIds[slot]}`);
        const release = (await ref.get()).data()!;
        saved[slot] = release;
        const content = decodeNested(release.publicContent);
        if (slot === 'Q1') delete content.taskBody;
        else {
          for (const card of content.taskBody.cards ?? []) for (const key of ['sourceLine', 'keyPhrase', 'ask']) delete card[key];
          for (const option of content.taskBody.options ?? []) delete option.gains;
          delete content.taskBody.checks;
          delete content.taskBody.facts;
        }
        await ref.update({ publicContent: encodeNested(content) });
      }
      for (const slot of SLOTS) {
        const res = await a.get(`/attempts/${attemptId}/tasks/${slot}`);
        expect(res.status).toBe(200);
        const json = (await res.json()) as Loose;
        if (slot === 'Q1') expect(json.taskBody).toBeUndefined();
      }
      const feedback = await a.get(`/attempts/${attemptId}/feedback`);
      expect(feedback.status).toBe(200);
      const rows = (await feedback.json()) as Loose[];
      expect(rows.find((r) => r.slot === 'Q1')!.taskBody).toBeUndefined();
    } finally {
      for (const slot of SLOTS) {
        if (saved[slot]) await h.live.db.doc(`lessons/${lessonId}/taskReleases/${releaseIds[slot]}`).set(saved[slot]);
      }
    }
  });
});
