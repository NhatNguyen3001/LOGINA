import { z } from 'zod';

const required = z.string().min(1);

const schema = (projects: string[]) =>
  z.object({
    STUDY_PROJECT_ID: required.refine((id) => projects.includes(id), 'is not an allowed study project'),
    STUDY_DATABASE_ID: required,
    STUDY_ID: required,
    BUILD_SHA: required.default('dev'),
  });

/** The sweeper reads no identity and holds no secret, so this is all of its configuration. */
export type StudyWorkerEnv = z.infer<ReturnType<typeof schema>>;

export function loadStudyWorkerEnv(env: Record<string, string | undefined>, opts: { allowProjects?: string[] } = {}): StudyWorkerEnv {
  const parsed = schema(opts.allowProjects ?? ['logina-research']).safeParse(env);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')} ${env[String(issue.path[0])] ? issue.message : 'is not set'}`);
  throw new Error(`Study worker configuration: ${problems.join('; ')}`);
}
