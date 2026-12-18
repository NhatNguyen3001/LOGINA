import { studyControls } from '@logina/db/study';
import type { Firestore } from 'firebase-admin/firestore';
import type { StudyEnv } from '../config.js';

interface Gate {
  enabled: boolean;
  controlOpen: boolean;
  synthetic: boolean;
  allowSynthetic: boolean;
}

/** APP-FLOW section 3: both switches on, or a synthetic study where synthetic runs are allowed. */
export const collectionIsOpen = ({ enabled, controlOpen, synthetic, allowSynthetic }: Gate): boolean =>
  (enabled && controlOpen) || (synthetic && allowSynthetic);

export async function readCollectionOpen(env: StudyEnv, db: Firestore, synthetic: boolean): Promise<boolean> {
  const control = env.STUDY_COLLECTION_ENABLED ? await studyControls.get(db, [env.STUDY_ID]) : null;
  return collectionIsOpen({
    enabled: env.STUDY_COLLECTION_ENABLED,
    controlOpen: control?.collectionOpen === true,
    synthetic,
    allowSynthetic: env.STUDY_ALLOW_SYNTHETIC,
  });
}
