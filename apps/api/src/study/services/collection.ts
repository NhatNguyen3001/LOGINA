import type { StudyConfig } from '@logina/contracts/study/internal';
import { studyControls, versions } from '@logina/db/study';
import type { Firestore } from 'firebase-admin/firestore';
import type { StudyEnv } from '../config.js';

interface Gate {
  enabled: boolean;
  controlOpen: boolean;
  synthetic: boolean;
  allowSynthetic: boolean;
  approved: boolean;
}

/**
 * APP-FLOW section 3: both switches on, or a synthetic study where synthetic runs are allowed.
 * A real study also needs an approved config.
 */
export const collectionIsOpen = ({ enabled, controlOpen, synthetic, allowSynthetic, approved }: Gate): boolean =>
  (enabled && controlOpen && (synthetic || approved)) || (synthetic && allowSynthetic);

/** Approval is the stored version's own `status`, which changes after import; `config.status` does not. */
export const readApproved = async (db: Firestore, { studyId, version }: Pick<StudyConfig, 'studyId' | 'version'>): Promise<boolean> =>
  (await versions.get(db, [studyId, version]))?.status === 'APPROVED';

export async function readCollectionOpen(env: StudyEnv, db: Firestore, config: StudyConfig): Promise<boolean> {
  const control = env.STUDY_COLLECTION_ENABLED ? await studyControls.get(db, [env.STUDY_ID]) : null;
  return collectionIsOpen({
    enabled: env.STUDY_COLLECTION_ENABLED,
    controlOpen: control?.collectionOpen === true,
    synthetic: config.isSynthetic,
    approved: env.STUDY_COLLECTION_ENABLED && !config.isSynthetic && (await readApproved(db, config)),
    allowSynthetic: env.STUDY_ALLOW_SYNTHETIC,
  });
}
