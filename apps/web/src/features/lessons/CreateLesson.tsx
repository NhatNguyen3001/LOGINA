import { useUnsavedText } from '@/lib/unsaved';
import { zodResolver } from '@hookform/resolvers/zod';
import type { MaterialMimeType } from '@logina/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useRef, useState, type DragEvent } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { Fold } from '@/components/logina/Fold';
import { Note } from '@/components/logina/Note';
import { Stepper } from '@/components/logina/Stepper';
import { ApiError, createLesson, getMe, getUploadUrl, newKey, registerMaterial, startAnalyze } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { qk } from '@/lib/query';
import { SAMPLE_PREFILL } from '@/lib/sample-prefill';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cardVariants } from '@/components/ui/card';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const ACCEPT = '.pdf,.docx';
const READABLE = /\.(pdf|docx)$/i;

const Form = z.object({
  title: z.string().trim().min(1),
  subject: z.string(),
  topic: z.string(),
  objective: z.string(),
  contentLocale: z.enum(['en', 'vi']),
});
type Form = z.infer<typeof Form>;

/** Survives Stop and a refused file, so nothing typed is lost and no second lesson is made. */
const kept: { form: Form | null; lessonId: string | null } = { form: null, lessonId: null };

export const clearKeptLesson = (): void => {
  kept.form = null;
  kept.lessonId = null;
};

type Material = { kind: 'file'; file: File } | { kind: 'sample' } | null;
type Problem = 'missing' | 'type' | null;

export function CreateLesson({ sampleAllowed = import.meta.env.VITE_DEMO_MODE === 'true' }: { sampleAllowed?: boolean }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [material, setMaterial] = useState<Material>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const me = useQuery({ queryKey: qk.me(), queryFn: getMe });
  const classId = me.data?.classIds[0];

  const { register, handleSubmit, control, setValue, getValues, formState: { errors, isDirty } } = useForm<Form>({
    resolver: zodResolver(Form),
    defaultValues: kept.form ?? { title: '', subject: '', topic: '', objective: '', contentLocale: i18n.language === 'vi' ? 'vi' : 'en' },
  });
  useUnsavedText(isDirty);

  const sampleFields = (locale: Form['contentLocale']) => Object.entries(SAMPLE_PREFILL[locale].lesson) as [keyof typeof SAMPLE_PREFILL.en.lesson, string][];
  /** The sample fills every field in the material's language, so a judge only has to press the main button. */
  const fillSample = (locale: Form['contentLocale']) => {
    for (const [name, value] of sampleFields(locale)) setValue(name, value, { shouldValidate: Boolean(errors[name]) });
  };

  const choose = (next: Exclude<Material, null>) => {
    analyze.reset();
    if (next.kind === 'file' && !READABLE.test(next.file.name)) {
      setProblem('type');
      return;
    }
    setProblem(null);
    if (next.kind === 'sample') fillSample(getValues('contentLocale'));
    /** The sample's own words must not name the teacher's file. */
    else if (material?.kind === 'sample') for (const [name, value] of sampleFields(getValues('contentLocale'))) if (getValues(name) === value) setValue(name, '');
    setMaterial(next);
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) choose({ kind: 'file', file });
  };

  const analyze = useMutation({
    mutationFn: async (values: Form) => {
      kept.form = values;
      const lessonId = kept.lessonId ?? (await createLesson({ title: values.title, subject: values.subject, topic: values.topic, level: 'basic', primaryClassId: classId!, objective: values.objective, contentLocale: values.contentLocale }, newKey())).id;
      kept.lessonId = lessonId;
      if (material?.kind === 'file') {
        const { file } = material;
        const { uploadId, url } = await getUploadUrl(lessonId, { fileName: file.name, contentType: file.type as MaterialMimeType, sizeBytes: file.size }, newKey());
        const put = await fetch(url, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
        if (!put.ok) throw new ApiError(put.status, 'INTERNAL');
        await registerMaterial(lessonId, { uploadId, title: values.title }, newKey());
      } else {
        await registerMaterial(lessonId, { sample: true }, newKey());
      }
      await startAnalyze(lessonId, newKey());
      return lessonId;
    },
    onSuccess: async (lessonId) => {
      clearKeptLesson();
      await queryClient.invalidateQueries({ queryKey: qk.lessons() });
      await navigate({ to: '/t/lessons/$id/analyze', params: { id: lessonId } });
    },
  });

  const submit = handleSubmit(
    (values) => {
      if (!material) setProblem('missing');
      else analyze.mutate(values);
    },
    () => {
      if (!material) setProblem('missing');
    },
  );

  const optional = <span className="hint font-normal">{t('teacher.t01.optional')}</span>;

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="contents">
      <nav className="crumbs">
        <Link to="/t/lessons">{t('common.lessonSets')}</Link>
        <span>/</span>
        <span>{t('teacher.t01.crumb')}</span>
      </nav>
      <Stepper current={0} />
      <div className="stack">
        <h1 className="h1">{t('teacher.t01.title')}</h1>
        <p className="lede">{t('teacher.t01.lede')}</p>
      </div>
      <div className="cols">
        <div className={cardVariants()}>
          <div
            className={cn('drop', dragging && 'over')}
            data-testid="drop"
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
          >
            {material ? (
              <p className="s15 b" role="status">{material.kind === 'file' ? material.file.name : t('teacher.t01.sampleChosen')}</p>
            ) : (
              <p className="s15 b">{t('teacher.t01.drop')}</p>
            )}
            <p className="s13 muted">{t(material?.kind === 'sample' ? 'teacher.t01.sampleNote' : 'teacher.t01.fileHint')}</p>
            <div className="row justify-center">
              <input ref={fileInput} type="file" accept={ACCEPT} className="vh" aria-label={t('teacher.t01.chooseFile')} tabIndex={-1} onChange={(event) => {
                const file = event.target.files?.[0];
                /** Cleared so choosing the same file again still counts as a change. */
                event.target.value = '';
                if (file) choose({ kind: 'file', file });
              }} />
              <button type="button" className={buttonVariants({ variant: 'secondary' })} onClick={() => fileInput.current?.click()}>{t(analyze.isError || material?.kind === 'file' ? 'teacher.t01.refusal.chooseAnother' : 'teacher.t01.chooseFile')}</button>
              {sampleAllowed ? <button type="button" className={buttonVariants({ variant: 'secondary' })} onClick={() => choose({ kind: 'sample' })}>{t('teacher.t01.useSample')}</button> : null}
            </div>
          </div>
          {problem ? <Note kind="err">{t(problem === 'type' ? 'errors.FILE_TYPE' : 'teacher.t01.noMaterial')}</Note> : null}
          {analyze.isError ? (
            <Note kind="err">
              <span className="b">{t('teacher.t01.refusal.title')}</span>
              <p>{t(errorText(analyze.error))}</p>
            </Note>
          ) : null}
          <div className="field">
            <label htmlFor="title">{t('teacher.t01.lessonTitle')}</label>
            <Input id="title" aria-invalid={Boolean(errors.title)} {...register('title')} />
            {errors.title ? <span className="hint text-red" role="alert">{t('teacher.t01.requiredError')}</span> : null}
          </div>
          <Fold look="line" title={t('teacher.t01.more')}>
            <div className="field">
              <label htmlFor="objective">{t('teacher.t01.goal')} {optional}</label>
              <Input id="objective" placeholder={t('teacher.t01.goalExample')} {...register('objective')} />
            </div>
            <div className="two-fields">
              <div className="field">
                <label htmlFor="subject">{t('teacher.t01.subject')} {optional}</label>
                <Input id="subject" placeholder={t('teacher.t01.subjectExample')} {...register('subject')} />
              </div>
              <div className="field">
                <label htmlFor="topic">{t('teacher.t01.topic')} {optional}</label>
                <Input id="topic" placeholder={t('teacher.t01.topicExample')} {...register('topic')} />
              </div>
            </div>
            <div className="field">
              <label htmlFor="contentLocale">{t('teacher.t01.language')}</label>
              <Controller
                control={control}
                name="contentLocale"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={(value) => {
                    field.onChange(value);
                    if (material?.kind === 'sample') fillSample(value as Form['contentLocale']);
                  }}>
                    <SelectTrigger id="contentLocale" onBlur={field.onBlur}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="en">{t('common.lang.en')}</SelectItem>
                      <SelectItem value="vi">{t('common.lang.vi')}</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
              <p className="hint">{t('teacher.t01.languageHint')}</p>
            </div>
          </Fold>
          <div className="row">
            {classId ? null : <p className="hint">{t(me.isError ? 'errors.generic' : 'common.loading')}</p>}
            <span className="sp" />
            <button type="submit" className={buttonVariants()} aria-busy={analyze.isPending} disabled={analyze.isPending || !classId}>{t('teacher.t01.analyze')}</button>
          </div>
        </div>
        <div className="well stack">
          <h2 className="s15 b">{t('teacher.t01.guide.title')}</h2>
          <p className="s13 sec">{t('teacher.t01.guide.content')}</p>
          <p className="s13 sec">{t('teacher.t01.guide.structure')}</p>
        </div>
      </div>
    </form>
  );
}
