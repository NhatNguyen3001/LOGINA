import type { ChallengeContent, QuestionContent, StudyBundle } from '@logina/contracts/study/internal';
import { challenges, questions, versions } from '@logina/db/study';
import { canonicalHash } from '@logina/domain';
import type { Firestore } from 'firebase-admin/firestore';
import { StudyError } from './errors.js';

/** Code-point order, so the hash never depends on a machine's locale. */
const by = <T>(id: (item: T) => string) => (a: T, b: T) => (id(a) < id(b) ? -1 : id(a) > id(b) ? 1 : 0);

/** A version's content in its one hashing order. The importer writes this hash; the cache checks it. */
export function inHashOrder({ config, texts, questions, challenges }: StudyBundle): StudyBundle {
  return {
    config,
    texts,
    questions: [...questions].sort(by<QuestionContent>((q) => q.questionId)),
    challenges: [...challenges].sort(by<ChallengeContent>((c) => c.challengeId)),
  };
}

export const contentHashOf = (bundle: StudyBundle): string => canonicalHash(inHashOrder(bundle));

const MAX_VERSIONS = 4;

async function loadVersion(db: Firestore, studyId: string, version: string): Promise<StudyBundle> {
  const stored = await versions.get(db, [studyId, version]);
  if (!stored) throw new StudyError('RESOURCE_NOT_FOUND', 'Not found.');
  const refs = [
    ...stored.questionIds.map((id) => questions.ref(db, studyId, version, id)),
    ...stored.challengeIds.map((id) => challenges.ref(db, studyId, version, id)),
  ];
  const docs = (await db.getAll(...refs)).map((doc) => doc.data());
  const bundle = inHashOrder({
    config: stored.config,
    texts: stored.texts,
    questions: docs.slice(0, stored.questionIds.length) as QuestionContent[],
    challenges: docs.slice(stored.questionIds.length) as ChallengeContent[],
  });
  // A missing or edited document changes the hash, so nothing unverified is ever served.
  if (contentHashOf(bundle) !== stored.contentHash) {
    throw new StudyError('INTERNAL', 'Something went wrong. Please try again.');
  }
  return bundle;
}

/** Study content is write-once per version, so it is read once and never inside a transaction. */
export class StudyContentCache {
  private readonly entries = new Map<string, Promise<StudyBundle>>();

  constructor(
    db: Firestore,
    private readonly load = (studyId: string, version: string) => loadVersion(db, studyId, version),
  ) {}

  getVersion(studyId: string, version: string): Promise<StudyBundle> {
    const key = `${studyId}@${version}`;
    let entry = this.entries.get(key);
    if (entry) this.entries.delete(key);
    else {
      entry = this.load(studyId, version);
      // A failed load is not remembered: the next request tries again.
      entry.catch(() => this.entries.delete(key));
    }
    this.entries.set(key, entry);
    if (this.entries.size > MAX_VERSIONS) this.entries.delete(this.entries.keys().next().value!);
    return entry;
  }
}
