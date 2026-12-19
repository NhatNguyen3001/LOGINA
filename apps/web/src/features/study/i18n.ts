import { createInstance, type TOptions } from 'i18next';
import { useTranslation } from 'react-i18next';
import vi from './i18n/vi.json';

export const studyI18n = createInstance();

if (typeof document !== 'undefined') document.documentElement.lang = 'vi';

export const studyI18nReady = studyI18n.init({
  lng: 'vi',
  supportedLngs: ['vi'],
  fallbackLng: false,
  resources: { vi: { translation: vi } },
  interpolation: { escapeValue: false },
});

type TranslationKey<T> = {
  [Key in keyof T & string]: T[Key] extends string | readonly unknown[]
    ? Key
    : `${Key}.${TranslationKey<T[Key]>}`;
}[keyof T & string];

export function useStudyText() {
  const { t } = useTranslation(undefined, { i18n: studyI18n });
  return (key: TranslationKey<typeof vi>, options?: TOptions): string => t(key, options);
}

export function useInstructionSteps() {
  const { t: translateStudy } = useTranslation(undefined, { i18n: studyI18n });
  return translateStudy('study.instructions.steps', { returnObjects: true }) as string[];
}
