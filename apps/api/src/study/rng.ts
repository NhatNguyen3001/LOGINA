import { randomInt } from 'node:crypto';
import type { Rng } from '@logina/domain/study';

export const cryptoRng: Rng = { randomInt: (maxExclusive) => randomInt(maxExclusive) };
