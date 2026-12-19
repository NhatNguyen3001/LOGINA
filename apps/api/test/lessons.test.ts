import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { AttemptDTO, ClassTrackingDTO, LessonDTO, LessonListDTO, MaterialRefusalDTO, StudentTaskDTO } from '@logina/contracts';
import { findRestrictedKeys } from '@logina/contracts';
import { harness, minimalLesson, seedAssigned, type Client, type Harness } from './helpers.js';

let h: Harness;
let a: Client;
let b: Client;

const pdf = async (pages: number): Promise<Buffer> => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage();
  return Buffer.from(await doc.save());
};
const docx = Buffer.from('PK\u0003\u0004word/document.xml');

const newLesson = async (client: Client, extra: object = {}) =>
  LessonDTO.parse(await (await client.post('/lessons', { ...minimalLesson(client.workspace.classId), ...extra })).json());

/** Stands in for the browser's PUT to the signed URL. */
async function upload(client: Client, lessonId: string, bytes: Buffer, fileName = 'file.pdf', contentType = 'application/pdf') {
  const response = await client.post(`/lessons/${lessonId}/materials/upload-url`, { fileName, contentType, sizeBytes: bytes.length });
  const { uploadId } = (await response.json()) as { uploadId: string };
  const ext = contentType === 'application/pdf' ? 'pdf' : 'docx';
  await h.live.bucket.file(`uploads/${lessonId}/${uploadId}.${ext}`).save(bytes);
  return { uploadId, path: `uploads/${lessonId}/${uploadId}.${ext}` };
}

const register = (client: Client, lessonId: string, uploadId: string) =>
  client.post(`/lessons/${lessonId}/materials`, { uploadId, title: 'Material' });

beforeAll(async () => {
  h = await harness({ liveUploadsPerDay: 1000 });
  [a, b] = await Promise.all([h.client(), h.client()]);
});

afterAll(async () => {
  await h.close();
});

describe('lessons', () => {
  it('creates lesson with editorTeacherIds from the class teacherIds and stage CREATE', async () => {
    const lesson = await newLesson(a);
    expect(lesson).toMatchObject({ stage: 'CREATE', editorTeacherIds: [a.workspace.teacherUid], version: 1 });
  });

  it('contentLocale defaults to the teacher uiLocale and accepts en or vi', async () => {
    expect((await newLesson(a)).contentLocale).toBe('en');
    expect((await newLesson(a, { contentLocale: 'vi' })).contentLocale).toBe('vi');
  });

  it('GET /lessons lists only this workspace', async () => {
    const lesson = await newLesson(a);
    const own = (await (await a.get('/lessons')).json()) as { lessons: { id: string; primaryClassName: string }[] };
    const other = (await (await b.get('/lessons')).json()) as { lessons: { id: string }[] };
    expect(own.lessons.find((l) => l.id === lesson.id)?.primaryClassName).toBe('12A3');
    expect(other.lessons.map((l) => l.id)).not.toContain(lesson.id);
  });

  it('another workspace gets 404 for GET /lessons/:id', async () => {
    const lesson = await newLesson(a);
    expect((await b.get(`/lessons/${lesson.id}`)).status).toBe(404);
  });

  it('a lesson needs only a title; goal, subject and topic can be left out or empty', async () => {
    const { subject: _subject, topic: _topic, objective: _objective, ...rest } = minimalLesson(a.workspace.classId);
    expect(LessonDTO.parse(await (await a.post('/lessons', rest)).json())).toMatchObject({ title: 'Test lesson', subject: '', topic: '' });
    expect((await a.post('/lessons', { ...rest, subject: '', topic: '', objective: '' })).status).toBe(201);
  });

  it('title is required (400)', async () => {
    const { title: _title, ...rest } = minimalLesson(a.workspace.classId);
    expect((await a.post('/lessons', rest)).status).toBe(400);
  });

  it('a mutation needs no baseVersion on lessons and materials', async () => {
    const lesson = await newLesson(a);
    expect((await a.post(`/lessons/${lesson.id}/materials`, { sample: true })).status).toBe(201);
  });

  it('analyze enqueues PARSE, sets stage and shows as activeJobId', async () => {
    const lesson = await newLesson(a);
    await a.post(`/lessons/${lesson.id}/materials`, { sample: true });
    const job = (await (await a.post(`/lessons/${lesson.id}/analyze`)).json()) as { id: string; type: string };
    expect(job.type).toBe('PARSE');
    expect(h.enqueued).toContainEqual(expect.objectContaining({ jobId: job.id, type: 'PARSE', lessonId: lesson.id }));
    const after = LessonDTO.parse(await (await a.get(`/lessons/${lesson.id}`)).json());
    expect(after).toMatchObject({ stage: 'CLARIFY', activeJobId: job.id });
  });

  it('analyze without material is 409', async () => {
    const lesson = await newLesson(a);
    expect((await a.post(`/lessons/${lesson.id}/analyze`)).status).toBe(409);
  });

  it('a second analyze while a job runs is refused and starts nothing', async () => {
    const lesson = await newLesson(a);
    await a.post(`/lessons/${lesson.id}/materials`, { sample: true });
    await a.post(`/lessons/${lesson.id}/analyze`);
    const jobs = h.enqueued.length;
    const second = await a.post(`/lessons/${lesson.id}/analyze`);
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ code: 'JOB_RUNNING' });
    expect(h.enqueued).toHaveLength(jobs);
  });

  it('sample material attaches the seeded PDF in the lesson locale', async () => {
    const lesson = await newLesson(a, { contentLocale: 'vi' });
    await a.post(`/lessons/${lesson.id}/materials`, { sample: true });
    const materials = await h.live.db.collection(`lessons/${lesson.id}/materialVersions`).get();
    expect(materials.docs[0]?.data()).toMatchObject({ storagePath: 'demo/material.vi.pdf' });
    expect((await h.live.db.doc(`lessons/${lesson.id}`).get()).data()?.aiMode).toBe('SEEDED');
  });
});

describe('classes', () => {
  it('GET /classes/:id returns id and name only', async () => {
    const response = await a.get(`/classes/${a.workspace.classId}`);
    expect(await response.json()).toEqual({ id: a.workspace.classId, name: '12A3' });
  });

  it('a class in another workspace is 404', async () => {
    expect((await b.get(`/classes/${a.workspace.classId}`)).status).toBe(404);
  });
});

describe('materials', () => {
  it('upload-url refuses another type with FILE_TYPE', async () => {
    const lesson = await newLesson(a);
    const response = await a.post(`/lessons/${lesson.id}/materials/upload-url`, { fileName: 'a.png', contentType: 'image/png', sizeBytes: 10 });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'FILE_TYPE' });
  });

  it('upload-url over 20 MB is refused with FILE_TOO_LARGE', async () => {
    const lesson = await newLesson(a);
    const response = await a.post(`/lessons/${lesson.id}/materials/upload-url`, { fileName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 21 * 1024 * 1024 });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'FILE_TOO_LARGE' });
  });

  it('register refuses a file whose bytes are not a supported type with FILE_TYPE', async () => {
    const lesson = await newLesson(a);
    const { uploadId, path } = await upload(a, lesson.id, Buffer.from('plain text'));
    const response = await register(a, lesson.id, uploadId);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'FILE_TYPE' });
    expect((await h.live.bucket.file(path).exists())[0]).toBe(false);
  });

  it('TOO_MANY_PAGES refuses an 11-page PDF before any job is created', async () => {
    const lesson = await newLesson(a);
    const { uploadId } = await upload(a, lesson.id, await pdf(11), 'big.pdf');
    const response = await register(a, lesson.id, uploadId);
    expect(response.status).toBe(422);
    const body = MaterialRefusalDTO.parse(await response.json());
    expect(body).toEqual({ code: 'TOO_MANY_PAGES', detail: { fileName: 'big.pdf', pageCount: 11, limit: 10 } });
    expect((await h.live.db.collection(`lessons/${lesson.id}/materialVersions`).get()).empty).toBe(true);
  });

  it('an unreadable PDF is refused with UNREADABLE', async () => {
    const lesson = await newLesson(a);
    const { uploadId } = await upload(a, lesson.id, Buffer.from('%PDF-broken'));
    const response = await register(a, lesson.id, uploadId);
    expect(await response.json()).toMatchObject({ code: 'UNREADABLE' });
  });

  it('a 2-page PDF registers with pageCount 2, unitKind PAGE and aiMode LIVE', async () => {
    const lesson = await newLesson(a);
    const { uploadId } = await upload(a, lesson.id, await pdf(2));
    expect((await register(a, lesson.id, uploadId)).status).toBe(201);
    const material = (await h.live.db.collection(`lessons/${lesson.id}/materialVersions`).get()).docs[0]?.data();
    expect(material).toMatchObject({ pageCount: 2, unitKind: 'PAGE', parseStatus: 'PENDING' });
    expect((await h.live.db.doc(`lessons/${lesson.id}`).get()).data()?.aiMode).toBe('LIVE');
  });

  it('a DOCX registers with unitKind SECTION and aiMode LIVE', async () => {
    const lesson = await newLesson(a);
    const { uploadId } = await upload(a, lesson.id, docx, 'a.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect((await register(a, lesson.id, uploadId)).status).toBe(201);
    expect((await h.live.db.collection(`lessons/${lesson.id}/materialVersions`).get()).docs[0]?.data().unitKind).toBe('SECTION');
  });

  it('view-url is a signed read URL for this workspace and never exposes storagePath', async () => {
    const lesson = await newLesson(a);
    await a.post(`/lessons/${lesson.id}/materials`, { sample: true });
    const materialId = (await h.live.db.collection(`lessons/${lesson.id}/materialVersions`).get()).docs[0]!.id;
    const response = await a.get(`/lessons/${lesson.id}/materials/${materialId}/view-url`);
    const body = (await response.json()) as { url: string; expiresAt: string };
    expect(Object.keys(body).sort()).toEqual(['expiresAt', 'url']);
    expect(findRestrictedKeys(body, 'teacher')).toEqual([]);
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 9 * 60 * 1000);
    expect((await b.get(`/lessons/${lesson.id}/materials/${materialId}/view-url`)).status).toBe(404);
  });
});

describe('jobs', () => {
  const seedJob = async (client: Client, fields: object) => {
    const lesson = await newLesson(client);
    const id = `job_${randomUUID()}`;
    await h.live.db.doc(`jobs/${id}`).set({
      schoolId: client.workspace.schoolId,
      lessonId: lesson.id,
      type: 'PARSE',
      status: 'RUNNING',
      steps: [],
      targetIds: [],
      ...fields,
    });
    return { id, lesson };
  };

  it('JobDTO exposes steps and errorCode but not error details', async () => {
    const { id } = await seedJob(a, { status: 'FAILED', error: { code: 'UNREADABLE', detail: 'x' } });
    const body = await (await a.get(`/jobs/${id}`)).json();
    expect(body).toMatchObject({ errorCode: 'UNREADABLE' });
    expect(body).not.toHaveProperty('error');
  });

  it('JobDTO carries the model thoughts for the wait screen', async () => {
    const trace = [{ step: 'claims', at: 12, title: 'Checking', text: 'The shares add up.' }];
    const { id } = await seedJob(a, { trace });
    expect(await (await a.get(`/jobs/${id}`)).json()).toMatchObject({ trace });
  });

  it('a job in another workspace is 404', async () => {
    const { id } = await seedJob(a, {});
    expect((await b.get(`/jobs/${id}`)).status).toBe(404);
  });

  it('cancel sets CANCELLED and is idempotent', async () => {
    const { id } = await seedJob(a, {});
    const key = randomUUID();
    expect(await (await a.post(`/jobs/${id}/cancel`, {}, key)).json()).toMatchObject({ status: 'CANCELLED' });
    expect((await a.post(`/jobs/${id}/cancel`, {}, key)).status).toBe(200);
  });

  it('cancel of a DONE job returns 409', async () => {
    const { id } = await seedJob(a, { status: 'DONE' });
    expect((await a.post(`/jobs/${id}/cancel`)).status).toBe(409);
  });

  it('answer USE_DETECTED switches contentLocale and re-enqueues the job', async () => {
    const { id, lesson } = await seedJob(a, { status: 'NEEDS_INPUT', question: { kind: 'LANGUAGE_MISMATCH', detected: 'vi', chosen: 'en' } });
    const body = await (await a.post(`/jobs/${id}/answer`, { choice: 'USE_DETECTED' })).json();
    expect(body).toMatchObject({ status: 'QUEUED' });
    expect((await h.live.db.doc(`lessons/${lesson.id}`).get()).data()?.contentLocale).toBe('vi');
    expect(h.enqueued.map((job) => job.jobId)).toContain(id);
  });

  it('answer KEEP_CHOSEN keeps contentLocale', async () => {
    const { id, lesson } = await seedJob(a, { status: 'NEEDS_INPUT', question: { kind: 'LANGUAGE_MISMATCH', detected: 'vi', chosen: 'en' } });
    await a.post(`/jobs/${id}/answer`, { choice: 'KEEP_CHOSEN' });
    expect((await h.live.db.doc(`lessons/${lesson.id}`).get()).data()?.contentLocale).toBe('en');
  });

  it('answer on a job that is not NEEDS_INPUT is 409', async () => {
    const { id } = await seedJob(a, {});
    expect((await a.post(`/jobs/${id}/answer`, { choice: 'KEEP_CHOSEN' })).status).toBe(409);
  });
});

describe('deleting a lesson', () => {
  const del = (client: Client, lessonId: string) => client.post(`/lessons/${lessonId}/delete`, {});

  it('removes the lesson, its uploaded file, its jobs, assignments and attempts, and nothing else', async () => {
    const lesson = await newLesson(a);
    const kept = await newLesson(a);
    const { schoolId } = a.workspace;
    const { db } = h.live;
    const path = `uploads/${lesson.id}/${randomUUID()}.pdf`;
    await h.live.bucket.file(path).save(Buffer.from('%PDF'));
    await db.doc(`lessons/${lesson.id}/materialVersions/mv1`).set({ storagePath: path });
    const own = { schoolId, lessonId: lesson.id };
    await Promise.all([
      db.doc(`jobs/job_del_${lesson.id}`).set(own),
      db.doc(`assignments/asg_del_${lesson.id}`).set(own),
      db.doc(`attempts/att_del_${lesson.id}`).set({ ...own, assignmentId: `asg_del_${lesson.id}` }),
      db.doc(`assignments/asg_keep_${kept.id}`).set({ schoolId, lessonId: kept.id }),
    ]);

    const response = await del(a, lesson.id);
    expect(response.status).toBe(200);
    expect((await a.get(`/lessons/${lesson.id}`)).status).toBe(404);
    const list = (await (await a.get('/lessons')).json()) as { lessons: { id: string }[] };
    expect(list.lessons.map((l) => l.id)).not.toContain(lesson.id);
    expect(list.lessons.map((l) => l.id)).toContain(kept.id);
    for (const doc of [`jobs/job_del_${lesson.id}`, `assignments/asg_del_${lesson.id}`, `attempts/att_del_${lesson.id}`]) expect((await db.doc(doc).get()).exists, doc).toBe(false);
    expect((await db.doc(`assignments/asg_keep_${kept.id}`).get()).exists).toBe(true);
    expect((await h.live.bucket.file(path).exists())[0]).toBe(false);
  });

  it('another workspace cannot delete it', async () => {
    const lesson = await newLesson(a);
    expect((await del(b, lesson.id)).status).toBe(404);
    expect((await a.get(`/lessons/${lesson.id}`)).status).toBe(200);
  });

  it('a lesson with a running job is not deleted, so the worker never writes into a removed lesson', async () => {
    const lesson = await newLesson(a);
    await h.live.db.doc(`lessons/${lesson.id}`).update({ activeJobId: 'job_running' });
    const response = await del(a, lesson.id);
    expect(response.status).toBe(409);
    expect(((await response.json()) as { code: string }).code).toBe('JOB_RUNNING');
    expect((await a.get(`/lessons/${lesson.id}`)).status).toBe(200);
  });
});

describe('result line on the lesson list', () => {
  let h2: Harness;
  let t: Client;
  let other: Client;
  let lessonId: string;
  let assignmentId: string;
  let attemptId: string;
  const extra: string[] = [];
  const rest: [string, object][] = [
    ['Q2', { slot: 'Q2', orderedCardIds: ['K1', 'K2', 'K3', 'K4'] }],
    ['Q3', { slot: 'Q3', judgmentOptionId: 'O1', tradeOffId: 'D1', reasonId: 'R1' }],
    ['Q4', { slot: 'Q4', placements: [{ slotId: 'shown', cardId: 'C1' }, { slotId: 'missing', cardId: 'C3' }, { slotId: 'needed', cardId: 'C5' }] }],
    ['Q5', { slot: 'Q5', answers: [{ starterId: 's1', text: 'they need skills' }, { starterId: 's2', text: 'steady income' }, { starterId: 's3', text: 'better living conditions' }] }],
  ];
  const listed = async (client: Client) => LessonListDTO.parse(await (await client.get('/lessons')).json()).lessons;

  beforeAll(async () => {
    h2 = await harness({}, {}, { runJobs: ['GENERATE', 'RERUN'] });
    [t, other] = await Promise.all([h2.client(), h2.client()]);
    ({ lessonId, assignmentId } = await seedAssigned(h2, t));
    attemptId = AttemptDTO.parse(await (await t.post(`/assignments/${assignmentId}/attempts`)).json()).attemptId;
  }, 240_000);

  afterAll(async () => {
    await Promise.all(extra.map((path) => h2.live.db.recursiveDelete(h2.live.db.doc(path))));
    await h2.live.db.doc(`participants/${t.session.uid}`).delete();
    await h2.close();
  });

  it('a lesson with an assignment but no submitted task has no result', async () => {
    const lesson = (await listed(t)).find((l) => l.id === lessonId)!;
    expect(lesson.latestAssignmentId).toBe(assignmentId);
    expect(lesson).not.toHaveProperty('result');
  });

  it('a lesson with no assignment has no result key', async () => {
    const bare = LessonDTO.parse(await (await t.post('/lessons', minimalLesson(t.workspace.classId))).json());
    const lesson = (await listed(t)).find((l) => l.id === bare.id)!;
    expect(lesson).not.toHaveProperty('result');
  });

  it('counts a finished attempt as five answers and matches the class results page', async () => {
    const task = StudentTaskDTO.parse(await (await t.get(`/attempts/${attemptId}/tasks/Q1`)).json()) as Extract<StudentTaskDTO, { slot: 'Q1' }>;
    const artifact = { slot: 'Q1', answerId: task.answers[1]!.id, evidenceId: task.evidence[2]!.id };
    const final = { slot: 'Q1', answerId: task.answers[0]!.id, evidenceId: task.evidence[0]!.id };
    await t.post(`/attempts/${attemptId}/tasks/Q1/lock`, { artifact, initialConfidence: 7, secondsOnTask: 40, answerChanges: [] });
    await t.post(`/attempts/${attemptId}/tasks/Q1/submit`, { choice: 'REVISE', finalArtifact: final, finalConfidence: 8, secondsToFirstChange: 9, answerChanges: [] });

    const one = (await listed(t)).find((l) => l.id === lessonId)!;
    expect(one.result).toEqual({ studentsDone: 0, answersRight: 1, answersTotal: 1 });

    for (const [slot, art] of rest) {
      await t.post(`/attempts/${attemptId}/tasks/${slot}/lock`, { artifact: art, initialConfidence: 6 });
      await t.post(`/attempts/${attemptId}/tasks/${slot}/submit`, { choice: 'KEEP', finalArtifact: art, finalConfidence: 6 });
    }
    const tracking = ClassTrackingDTO.parse(await (await t.get(`/assignments/${assignmentId}/tracking`)).json());
    const right = Object.values(tracking.rightAtEndBySlot).reduce((sum, n) => sum + n, 0);
    const done = (await listed(t)).find((l) => l.id === lessonId)!;
    expect(done.result).toEqual({ studentsDone: 1, answersRight: right, answersTotal: 5 });
    expect(tracking.counts.complete).toBe(1);
  });

  it('another workspace sees neither the lesson nor its figures', async () => {
    expect((await listed(other)).map((l) => l.id)).not.toContain(lessonId);
    const stolen = LessonDTO.parse(await (await other.post('/lessons', minimalLesson(other.workspace.classId))).json());
    await h2.live.db.doc(`lessons/${stolen.id}`).update({ latestAssignmentId: assignmentId });
    expect((await listed(other)).find((l) => l.id === stolen.id)).not.toHaveProperty('result');
  });

  it('counts several students, only complete ones as done', async () => {
    const db = h2.live.db;
    const copy = `${assignmentId}_two`;
    extra.push(`assignments/${copy}`);
    await db.doc(`assignments/${copy}`).set((await db.doc(`assignments/${assignmentId}`).get()).data()!);
    for (const [name, status, count] of [['fakeP', 'COMPLETE', 5], ['fakeQ', 'IN_PROGRESS', 2]] as const) {
      const id = `att_${name}_${copy}`;
      extra.push(`attempts/${id}`);
      const src = `attempts/${attemptId}`;
      await db.doc(`attempts/${id}`).set({ ...(await db.doc(src).get()).data()!, assignmentId: copy, studentId: name, status, submittedCount: count });
      for (const slot of ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'].slice(0, count)) await db.doc(`attempts/${id}/tasks/${slot}`).set((await db.doc(`${src}/tasks/${slot}`).get()).data()!);
    }
    await db.doc(`lessons/${lessonId}`).update({ latestAssignmentId: copy });
    const lesson = (await listed(t)).find((l) => l.id === lessonId)!;
    expect(lesson.result?.studentsDone).toBe(1);
    expect(lesson.result?.answersTotal).toBe(7);
  });

  it('a lesson whose result cannot load loses only its own line', async () => {
    const db = h2.live.db;
    const broken = `${assignmentId}_broken`;
    const bad = LessonDTO.parse(await (await t.post('/lessons', minimalLesson(t.workspace.classId))).json());
    extra.push(`assignments/${broken}`);
    const data = (await db.doc(`assignments/${assignmentId}`).get()).data()!;
    await db.doc(`assignments/${broken}`).set({ ...data, lessonId: bad.id, releaseIds: { ...data.releaseIds, Q1: 'rel_missing' } });
    const src = `attempts/${attemptId}`;
    const copyId = `att_fakeB_${broken}`;
    extra.push(`attempts/${copyId}`);
    await db.doc(`attempts/${copyId}`).set({ ...(await db.doc(src).get()).data()!, assignmentId: broken, studentId: 'fakeB' });
    await db.doc(`attempts/${copyId}/tasks/Q1`).set((await db.doc(`${src}/tasks/Q1`).get()).data()!);
    await db.doc(`lessons/${bad.id}`).update({ latestAssignmentId: broken });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = await t.get('/lessons');
    expect(response.status).toBe(200);
    const lessons = LessonListDTO.parse(await response.json()).lessons;
    expect(lessons.find((l) => l.id === bad.id)).not.toHaveProperty('result');
    expect(lessons.find((l) => l.id === lessonId)?.result).toBeDefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('an assignment that belongs to another lesson gives no result', async () => {
    const other2 = LessonDTO.parse(await (await t.post('/lessons', minimalLesson(t.workspace.classId))).json());
    await h2.live.db.doc(`lessons/${other2.id}`).update({ latestAssignmentId: assignmentId });
    expect((await listed(t)).find((l) => l.id === other2.id)).not.toHaveProperty('result');
  });
});
