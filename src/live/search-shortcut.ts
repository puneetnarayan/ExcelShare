import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { OPEN_LINKS_IN_NEW_TAB } from '@/components/ui/AppLink';
import { useAuth } from '@/auth/AuthContext';

export const SEARCH_SHORTCUT_LABEL = 'Shift+Alt+F';

/**
 * Shift+Alt+F opens the Search page (in a new tab, like every in-app link). On the Search page itself it just puts the
 * cursor in the box. Works on every signed-in screen, also while typing in a field or the spreadsheet.
 */
export function useSearchShortcut(): void {
  const { state } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const role = state.status === 'authenticated' ? state.user.role : null;
  useEffect(() => {
    if (!role) return;
    const target = role === 'ADMIN' ? '/admin/search' : '/vendor/search';
    const onKey = (e: KeyboardEvent) => {
      // e.code, not e.key: with Alt held the key can be a different character (for example on a Mac).
      if (e.code !== 'KeyF' || !e.shiftKey || !e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (pathname === target) {
        const box = document.querySelector<HTMLInputElement>('[data-testid="global-search-input"]');
        box?.focus();
        box?.select();
      } else if (OPEN_LINKS_IN_NEW_TAB) window.open(target, '_blank', 'noopener');
      else navigate(target);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [role, pathname, navigate]);
}
