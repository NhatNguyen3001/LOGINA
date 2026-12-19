import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { applySessionLocale, setUserLocaleSaver, switchLanguage, takePendingChoice } from '@/i18n';
import { getMe, updateMe } from './api';
import { qk, queryClient } from './query';

/** Applies the saved language once the session is known, and saves later switches. A choice made while the session loaded wins, and is saved. */
export function useSessionLocale(): void {
  const me = useQuery({ queryKey: qk.me(), queryFn: getMe });
  const uiLocale = me.data?.uiLocale;
  useEffect(() => {
    if (!uiLocale) return;
    setUserLocaleSaver(async (lang) => {
      const saved = await updateMe({ uiLocale: lang });
      /** Questions and answers come from the server in the saved language; wait for all of them before the words switch. */
      await queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== qk.me()[0] });
      queryClient.setQueryData(qk.me(), saved);
    });
    const chosen = takePendingChoice();
    if (chosen && chosen !== uiLocale) void switchLanguage(chosen);
    else void applySessionLocale(uiLocale);
  }, [uiLocale]);
}
