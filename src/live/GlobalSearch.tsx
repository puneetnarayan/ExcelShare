import { useMemo, useRef, useState } from 'react';
import { addRecentSearch, clearRecentSearches, loadRecentSearches } from '@/lib/recent-searches';
import { useLocation } from 'react-router-dom';
import { SEARCH_LABEL, parseSearch, type SearchKind } from '@shared/search-query';
import { Link } from '@/components/ui/AppLink';
import { useAuth } from '@/auth/AuthContext';
import { useClickAway } from '@/lib/use-click-away';
import { Marked, SearchField, useSearchResults, useSlashFocus } from './search-ui';

const KIND_ICON: Record<SearchKind, string> = { vendor: '🏢', package: '🗂️', workbook: '📊', 'vendor-workbook': '📄', email: '✉️' };
const KINDS: SearchKind[] = ['vendor', 'package', 'workbook', 'vendor-workbook', 'email'];

/**
 * The search bar shown on every signed-in screen. Results appear as you type; "/" jumps to the box.
 * Admins search vendors, packages, master and vendor workbooks and e-mail addresses (server side). Vendors search
 * their own workbooks. Words are ANDed; the word OR between words ORs them. (The Search page has its own, larger box.)
 */
export function GlobalSearch({ compact = false }: { compact?: boolean }) {
  const { state } = useAuth();
  const { pathname } = useLocation();
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState<string[]>(() => loadRecentSearches());
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const parsed = useMemo(() => parseSearch(value), [value]);
  const onSearchPage = /\/search$/.test(pathname);
  const { hits, truncated, busy, error } = useSearchResults(onSearchPage ? '' : value);

  useSlashFocus(input);
  useClickAway(open, (t) => !!box.current?.contains(t), () => setOpen(false));
  // New results: highlight the first one (state adjusted while rendering, not in an effect).
  const [seenHits, setSeenHits] = useState(hits);
  if (seenHits !== hits) {
    setSeenHits(hits);
    setActive(hits.length ? 0 : -1);
  }

  if (state.status !== 'authenticated' || onSearchPage) return null;

  const grouped = KINDS.map((k) => ({ kind: k, items: hits.filter((h) => h.kind === k) })).filter((g) => g.items.length);
  const flat = grouped.flatMap((g) => g.items);
  const showPanel = open && value.trim().length > 0;
  const showRecent = open && value.trim().length === 0 && recent.length > 0;
  const remember = () => setRecent(addRecentSearch(value));

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (value) setValue('');
      else input.current?.blur();
      setOpen(false);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!flat.length) return;
      e.preventDefault();
      setOpen(true);
      setActive((a) => (e.key === 'ArrowDown' ? (a + 1) % flat.length : (a - 1 + flat.length) % flat.length));
    } else if (e.key === 'Enter' && active >= 0 && flat[active]) {
      e.preventDefault();
      remember();
      box.current?.querySelector<HTMLAnchorElement>(`[data-hit="${active}"]`)?.click();
    }
  };

  return (
    <div ref={box} data-testid="global-search" className={`relative ${compact ? 'w-44 focus-within:w-72' : 'w-full max-w-md'} transition-[width]`}>
      <SearchField
        value={value}
        onChange={(v) => {
          setValue(v);
          setOpen(true);
        }}
        inputRef={input}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        controls="global-search-results"
        expanded={showPanel}
      />
      {showRecent && (
        <div data-testid="recent-searches" className={`absolute ${compact ? 'left-0' : 'right-0'} top-9 z-50 flex max-w-[92vw] flex-wrap items-center gap-1 rounded-lg border border-navy-200 bg-white p-1.5 shadow-lg`}>
          <span className="px-1 text-[10px] font-semibold uppercase tracking-wide text-navy-500">Recent</span>
          {recent.map((q) => (
            <button key={q} type="button" data-testid="recent-search" onClick={() => { setValue(q); setOpen(true); input.current?.focus(); }} className="max-w-[10rem] truncate rounded-full border border-navy-100 bg-navy-50 px-2 py-0.5 text-xs text-navy-800 hover:border-orange-300 hover:bg-orange-50">
              {q}
            </button>
          ))}
          <button type="button" aria-label="Clear recent searches" title="Clear recent searches" onClick={() => { clearRecentSearches(); setRecent([]); }} className="px-1 text-xs text-navy-400 hover:text-navy-700">×</button>
        </div>
      )}
      {showPanel && (
        <div id="global-search-results" role="listbox" data-testid="global-search-results" className={`absolute ${compact ? 'left-0' : 'right-0'} top-9 z-50 max-h-[70vh] w-[28rem] max-w-[92vw] overflow-y-auto rounded-lg border border-navy-200 bg-white p-1 shadow-xl`}>
          {busy && !flat.length && <p className="px-3 py-2 text-sm text-navy-500">Searching…</p>}
          {error && <p role="alert" className="px-3 py-2 text-sm text-red-700">{error}</p>}
          {!busy && !error && !flat.length && <p className="px-3 py-2 text-sm text-navy-500">No matches. Words are ANDed; use OR between words for either.</p>}
          {grouped.map((g) => (
            <div key={g.kind}>
              <p className="px-2 pt-2 text-[11px] font-semibold uppercase tracking-wide text-navy-500">{KIND_ICON[g.kind]} {SEARCH_LABEL[g.kind]}</p>
              {g.items.map((h) => {
                const idx = flat.indexOf(h);
                return (
                  <Link key={`${h.kind}-${h.id}`} to={h.to} role="option" aria-selected={idx === active} data-hit={idx} data-plain onMouseEnter={() => setActive(idx)} onClick={() => { remember(); setOpen(false); }} className={`block rounded px-2 py-1.5 no-underline ${idx === active ? 'bg-orange-100' : ''}`}>
                    <span className="block truncate text-sm font-medium text-navy-900"><Marked text={h.title} parsed={parsed} /></span>
                    <span className="block truncate text-xs text-navy-500"><Marked text={h.subtitle} parsed={parsed} /></span>
                  </Link>
                );
              })}
            </div>
          ))}
          {truncated && <p className="px-3 py-1 text-xs text-navy-500">Showing the first matches of each kind: type more to narrow down, or open the Search page (Shift+Alt+F).</p>}
        </div>
      )}
    </div>
  );
}
