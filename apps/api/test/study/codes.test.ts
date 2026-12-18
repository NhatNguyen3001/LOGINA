import { createHmac } from 'node:crypto';
import { ParticipantCode } from '@logina/contracts/study';
import { describe, expect, it } from 'vitest';
import { codeHmac, generateCode, normaliseCode } from '../../src/study/codes.js';
import { cryptoRng } from '../../src/study/rng.js';

describe('participant codes', () => {
  it('B-04.3 a generated code matches the contract and passes its own check', () => {
    for (let i = 0; i < 500; i++) {
      const code = generateCode(cryptoRng);
      expect(ParticipantCode.parse(code)).toBe(code);
      expect(normaliseCode(code)).toBe(code);
    }
  });

  it('B-04.3 computes the Crockford mod-37 check symbol, including the five extra ones', () => {
    // Value 0..36 written as the last data character, so the check is the value itself mod 37.
    const rng = (last: number) => {
      const digits = [0, 0, 0, 0, 0, 0, 0, 0, Math.floor(last / 32), last % 32];
      return { randomInt: () => digits.shift()! };
    };
    expect(generateCode(rng(0))).toBe('00000-00000-0');
    expect(generateCode(rng(31))).toBe('00000-0000Z-Z');
    expect(generateCode(rng(32))).toBe('00000-00010-*');
    expect(generateCode(rng(36))).toBe('00000-00014-U');
    expect(generateCode(rng(37))).toBe('00000-00015-0');
  });

  it('B-04.3 normalises case, spaces, hyphens and the look-alike letters before the check', () => {
    expect(normaliseCode('7k3qp m2xra 2')).toBe('7K3QP-M2XRA-2');
    expect(normaliseCode('ooooo-ooooi-l')).toBe('00000-00001-1');
  });

  it('B-04.3 rejects a changed character, a wrong length and characters outside the alphabet', () => {
    const code = generateCode(cryptoRng);
    const changed = (code[0] === '0' ? '1' : '0') + code.slice(1);
    expect(normaliseCode(changed)).toBeNull();
    expect(normaliseCode(code.slice(0, -1))).toBeNull();
    expect(normaliseCode('U0000-00000-0')).toBeNull();
    expect(normaliseCode('')).toBeNull();
  });

  it('B-04.3 the lookup value is HMAC-SHA256 hex of the normalised code', () => {
    const key = Buffer.alloc(32, 7);
    expect(codeHmac('7K3QP-M2XRA-2', key)).toBe(createHmac('sha256', key).update('7K3QP-M2XRA-2').digest('hex'));
  });
});
