import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MeDTO } from '@logina/contracts';
import { harness, type Client, type Harness } from './helpers.js';

let h: Harness;
let a: Client;

beforeAll(async () => {
  h = await harness({ researchEnabled: false });
  a = await h.client();
}, 120_000);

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
});
