import { useEffect, type RefObject } from 'react';

/** A new step removes the button that was pressed. Without this, keyboard and screen reader users start again from the top. */
export function useHeadingFocus(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    const heading = root.current?.querySelector('h1');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [root]);
}
