import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AttemptDTO, MeDTO, StudentTaskDTO } from '@logina/contracts';
import { harness, seedAssigned, type Client, type Harness } from './helpers.js';

/** A known code, so the test can look for the one document a consent answer would claim. */
const CODE = vi.hoisted(() => `P-OFF${Date.now().toString(36).toUpperCase()}`);
vi.mock('@logina/domain', async (importOriginal) => ({ ...(await importOriginal<typeof import('@logina/domain')>()), newParticipantCode: () => CODE }));

let h: Harness;
let a: Client;

beforeAll(async () => {
  h = await harness({ researchEnabled: false, participantType: 'judge' }, {}, { runJobs: ['GENERATE', 'RERUN'] });
  a = await h.client();
}, 240_000);

afterAll(async () => {
  await h.live.db.doc(`participants/${a.session.uid}`).delete();
  await h.live.db.doc(`participantCodes/${CODE}`).delete();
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

  it('refuses a consent answer and writes no participant record or code', async () => {
    const response = await a.post('/me/consent', { consentVersion: '2026-11-v1', choice: 'AGREED' });
    expect(response.status).toBe(409);
    expect(((await response.json()) as { code: string }).code).toBe('RESEARCH_OFF');
    expect((await h.live.db.doc(`participants/${a.session.uid}`).get()).exists).toBe(false);
    expect((await h.live.db.doc(`participantCodes/${CODE}`).get()).exists).toBe(false);
  });

  it('writes no research row on a submit, even when the stored consent is AGREED', async () => {
    await h.live.db.doc(`participants/${a.session.uid}`).set({ consent: 'AGREED', consentVersion: '2026-11-v1', participantCode: 'P-TEST' });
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
