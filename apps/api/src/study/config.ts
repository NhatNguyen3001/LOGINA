import { z } from 'zod';

/** Formats and defaults: ARCHITECTURE section 3 and DEFAULTS section 2. Never a default for a project, resource or secret. */
const required = z.string().min(1);
const int = (fallback: number) =>
  z
    .string()
    .regex(/^\d+$/, 'must be a whole number')
    .transform(Number)
    .default(fallback);
/** Gates are closed unless set to exactly `true`; anything but `true` or `false` is a mistake. */
const gate = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const hmacKey = required.transform((value, ctx) => {
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) ctx.addIssue({ code: 'custom', message: 'must be a base64 32-byte key' });
  return key;
});

const sessionCreateRate = z
  .string()
  .regex(/^\d+,\d+$/, 'must be <per UID per hour>,<per address per hour>')
  .default('5,300')
  .transform((value) => {
    const [perUidPerHour, perAddressPerHour] = value.split(',').map(Number) as [number, number];
    return { perUidPerHour, perAddressPerHour };
  });

const schema = (projects: string[]) =>
  z.object({
    STUDY_PROJECT_ID: required.refine((id) => projects.includes(id), 'is not an allowed study project'),
    STUDY_DATABASE_ID: required,
    STUDY_IDENTITY_DATABASE_ID: required,
    STUDY_ID: required,
    STUDY_ACTIVE_VERSION: required,
    STUDY_CONTENT_BUCKET: required,
    STUDY_CODE_HMAC_SECRET: hmacKey,
    STUDY_CODE_KMS_KEY: required,
    STUDY_COLLECTION_ENABLED: gate,
    STUDY_ALLOW_SYNTHETIC: gate,
    STUDY_EVENTS_PER_ATTEMPT_MAX: int(500),
    STUDY_EVENTS_PER_SESSION_MAX: int(10_000),
    STUDY_LATE_EVENT_WINDOW_S: int(3600),
    STUDY_MAX_BODY_BYTES: int(262_144),
    STUDY_RATE_SESSION_CREATE: sessionCreateRate,
    STUDY_RATE_EVENTS: int(120),
    STUDY_ASSET_URL_TTL_S: int(900),
    STUDY_OPERATION_TTL_DAYS: int(7),
    BUILD_SHA: required.default('dev'),
    TRUSTED_PROXY_HOPS: int(1),
  });

/** The deployment's env. The research config of a study version is `StudyConfig` in the contracts. */
export type StudyEnv = z.infer<ReturnType<typeof schema>>;

export function loadStudyEnv(env: Record<string, string | undefined>, opts: { allowProjects?: string[] } = {}): StudyEnv {
  const parsed = schema(opts.allowProjects ?? ['logina-research']).safeParse(env);
  if (parsed.success) return parsed.data;
  // Names and reasons only: a value may be a secret.
  const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')} ${env[String(issue.path[0])] ? issue.message : 'is not set'}`);
  throw new Error(`Study configuration: ${problems.join('; ')}`);
}
