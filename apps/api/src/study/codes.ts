import { createHmac } from 'node:crypto';
import type { Rng } from '@logina/domain/study';

/** Crockford base32, then the five symbols only the mod-37 check character may use. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CHECK_SYMBOLS = `${ALPHABET}*~$=U`;
const LENGTH = 10;

function checkSymbol(data: string): string {
  let remainder = 0;
  for (const char of data) remainder = (remainder * 32 + ALPHABET.indexOf(char)) % 37;
  return CHECK_SYMBOLS[remainder]!;
}

const format = (data: string, check: string): string => `${data.slice(0, 5)}-${data.slice(5)}-${check}`;

/** A withdrawal code, `XXXXX-XXXXX-X`: 10 random characters (50 bits) and the check character. */
export function generateCode(rng: Rng): string {
  let data = '';
  for (let i = 0; i < LENGTH; i++) data += ALPHABET[rng.randomInt(ALPHABET.length)];
  return format(data, checkSymbol(data));
}

/** What a person typed, as the stored form; null unless the check character fits (verify before any lookup). */
export function normaliseCode(input: string): string | null {
  const chars = input.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (chars.length !== LENGTH + 1) return null;
  const data = chars.slice(0, LENGTH);
  const check = chars.slice(LENGTH);
  if ([...data].some((char) => !ALPHABET.includes(char)) || checkSymbol(data) !== check) return null;
  return format(data, check);
}

/** The lookup and uniqueness key of a code. `code` is the normalised form. */
export const codeHmac = (code: string, key: Buffer): string => createHmac('sha256', key).update(code).digest('hex');
