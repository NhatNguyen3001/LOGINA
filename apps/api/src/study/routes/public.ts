import { STUDY_API_PREFIX, STUDY_ROUTES } from '@logina/contracts/study';
import type { Hono } from 'hono';
import { respond } from '../../middleware/respond.js';
import type { StudyAppEnv } from '../context.js';
import { readCollectionOpen } from '../services/collection.js';
import type { SessionDeps } from '../services/session.js';

/** No token: what a person may read before taking part, or after losing their session. */
export function publicRoutes(app: Hono<StudyAppEnv>, deps: SessionDeps): void {
  const { env, db } = deps;
  const active = () => deps.content.getVersion(env.STUDY_ID, env.STUDY_ACTIVE_VERSION);
  const path = (route: { path: string }) => `${STUDY_API_PREFIX}${route.path}`;

  app.get(path(STUDY_ROUTES.getInformation), async (c) => {
    const { config, texts } = await active();
    return respond(c, STUDY_ROUTES.getInformation.response, {
      studyId: config.studyId,
      studyVersion: config.version,
      informationVersion: config.versions.information,
      title: texts.information.title,
      body: texts.information.body,
      estimatedMinutes: config.estimatedMinutes,
      maxMinutes: Math.ceil(config.sessionTtlSeconds / 60),
      locale: config.locale,
      contact: config.contact,
      collectionOpen: await readCollectionOpen(env, db, config.isSynthetic),
    });
  });

  app.get(path(STUDY_ROUTES.getForms), async (c) => {
    const { texts } = await active();
    return respond(c, STUDY_ROUTES.getForms.response, { formA: texts.formA, formB: texts.formB });
  });

  app.get(path(STUDY_ROUTES.getAbout), async (c) => {
    const { config, texts } = await active();
    return respond(c, STUDY_ROUTES.getAbout.response, {
      aboutVersion: config.versions.about,
      title: texts.about.title,
      body: texts.about.body,
      contact: config.contact,
    });
  });
}
