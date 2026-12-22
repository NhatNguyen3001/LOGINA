import { createHmac } from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

export type AnalysisKind = 'session' | 'attempt' | 'event' | 'assignment';

/** DATABASE-SCHEMA section 6: stable across exports of a study, and nothing of the raw ID survives. */
export function analysisId(key: Buffer, kind: AnalysisKind, rawId: string): string {
  const bytes = createHmac('sha256', key).update(`${kind}:${rawId}`).digest().subarray(0, 16);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0x1fff;
    bits += 8;
    for (; bits >= 5; bits -= 5) out += ALPHABET[(value >>> (bits - 5)) & 31];
  }
  return bits > 0 ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}
