import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AttemptDTO, MeDTO, StudentTaskDTO } from '@logina/contracts';
import { harness, seedAssigned, type Client, type Harness } from './helpers.js';

let h: Harness;
let a: Client;

beforeAll(async () => {
  h = await harness({ researchEnabled: false, participantType: 'judge' }, {}, { runJobs: ['GENERATE', 'RERUN'] });
  a = await h.client();
}, 240_000);

afterAll(async () => {
  await h.close();
});

describe('me with research off', () => {
  it('says research is off and stores no consent answer', async () => {
    const me = MeDTO.parse(await (await a.get('/me')).json());
    expect(me.researchEnabled).toBe(false);
    expect(me.participantCode).toBeUndefined();
    const person = (await h.live.db.doc(`participants/${a.session.uid}`).get()).data();
    expect(person?.consent).toBeUndefined();
    expect(person?.consentVersion).toBeUndefined();
  });

  it('writes no research row on a submit, even when the stored consent is AGREED', async () => {
    expect((await a.post('/me/consent', { consentVersion: '2026-11-v1', choice: 'AGREED' })).status).toBe(200);
    const { assignmentId } = await seedAssigned(h, a);
    const { attemptId } = AttemptDTO.parse(await (await a.post(`/assignments/${assignmentId}/attempts`)).json());
    const task = StudentTaskDTO.parse(await (await a.get(`/attempts/${attemptId}/tasks/Q1`)).json()) as Extract<StudentTaskDTO, { slot: 'Q1' }>;
    const artifact = { slot: 'Q1', answerId: task.answers[0]!.id, evidenceId: task.evidence[0]!.id };
    await a.post(`/attempts/${attemptId}/tasks/Q1/lock`, { artifact, initialConfidence: 7, secondsOnTask: 40, answerChanges: [] });
    const submit = await a.post(`/attempts/${attemptId}/tasks/Q1/submit`, { choice: 'KEEP', finalArtifact: artifact, finalConfidence: 8, secondsToFirstChange: 9, answerChanges: [] });
    expect(submit.status).toBe(200);
    const rows = await h.live.db.collection('researchRows').where('attemptId', '==', attemptId).get();
    expect(rows.empty).toBe(true);
  }, 240_000);
});
