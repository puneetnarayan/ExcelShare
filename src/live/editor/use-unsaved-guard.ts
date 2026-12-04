import { useEffect } from 'react';

export const UNSAVED_MESSAGE = 'You have changes that are not saved yet. Leave this page and lose them?';

/**
 * Warns before the user loses unsaved work: closing/reloading the tab (beforeunload) and
 * clicking any in-app link (the app uses BrowserRouter, which has no navigation blocker).
 * Browser Back/Forward inside the app cannot be intercepted by this router; edits are
 * therefore saved on blur so the unsaved window is short.
 */
export function useUnsavedGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.origin !== window.location.origin) return;
      if (!window.confirm(UNSAVED_MESSAGE)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);
}
