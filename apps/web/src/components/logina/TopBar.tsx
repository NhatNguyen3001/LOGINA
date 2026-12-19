import { Ellipsis } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { LANGS, LangSwitch } from './LangSwitch';
import { HomeLogo } from './Logo';
import { ModeToggle, THEMES } from './ModeToggle';
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { switchLanguage, useSwitchState, type Lang } from '@/i18n';
import { setTheme, useTheme, type Theme } from '@/lib/theme';
import { useMedia } from '@/lib/use-media';

/** On a phone the bar has no room for these, so the menu carries them. */
function Preferences() {
  const { t, i18n } = useTranslation();
  const { to: switchingTo, failed } = useSwitchState();
  const theme = useTheme();
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{t('common.language')}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={switchingTo ?? i18n.language}
        onValueChange={(value) => {
          if (switchingTo === null) void switchLanguage(value as Lang);
        }}
      >
        {LANGS.map(({ lang, label }) => (
          <DropdownMenuRadioItem key={lang} value={lang} lang={lang} className="min-h-11">{label}</DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      {failed ? <p role="alert" className="lang-failed sb-menu-failed">{t('common.langFailed')}</p> : null}
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{t('common.theme.label')}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={theme} onValueChange={(value) => setTheme(value as Theme)}>
        {THEMES.map(({ theme: option, icon: Icon }) => (
          <DropdownMenuRadioItem key={option} value={option} className="min-h-11">
            <Icon aria-hidden="true" />
            {t(`common.theme.${option}`)}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
}

interface TopBarProps {
  lesson?: string | undefined;
  /** The tracker, on pages that belong to a run or a lesson set. */
  progress?: ReactNode;
  /** A button that stays in the bar at every width. */
  action?: ReactNode;
  /** The items behind "More". */
  menu: ReactNode;
  moreRef?: Ref<HTMLButtonElement>;
}

/** The one bar at the top of every student and teacher page: where you are, and the few things you rarely need behind "More". */
export function TopBar({ lesson, progress, action, menu, moreRef }: TopBarProps) {
  const { t } = useTranslation();
  const phone = useMedia('(max-width: 860px)');
  const tight = useMedia('(max-width: 1100px)');
  return (
    <header className="sb-top">
      <div className="sb-start">
        <HomeLogo />
        {lesson && !tight ? <span className="sb-lesson">{lesson}</span> : null}
      </div>
      <div className="sb-mid">{progress}</div>
      <div className="sb-end">
        {phone ? null : (
          <>
            <LangSwitch />
            <ModeToggle />
          </>
        )}
        {action}
        <DropdownMenu>
          <DropdownMenuTrigger ref={moreRef} className="ibtn sb-more" aria-label={t('common.more')}>
            <Ellipsis className="ico" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="sb-menu">
            {lesson && tight ? <DropdownMenuLabel className="sb-menu-lesson">{lesson}</DropdownMenuLabel> : null}
            {menu}
            {phone ? <Preferences /> : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
