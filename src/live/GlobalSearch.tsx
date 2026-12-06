import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { highlightParts, matchesSearch, parseSearch, type SearchHit, type SearchKind } from '@shared/search-query';
import { Link } from '@/components/ui/AppLink';
import { useAuth } from '@/auth/AuthContext';
import { adminApi } from '@/lib/admin-api';
import { useClickAway } from '@/lib/use-click-away';
import { vendorApi } from './vendor-api';

const KIND_LABEL: Record<SearchKind, { label: string; icon: string }> = {
  vendor: { label: 'Vendors', icon: '🏢' },
  package: { label: 'Packages', icon: '🗂️' },
  workbook: { label: 'Master workbooks', icon: '📊' },
  'vendor-workbook': { label: 'Vendor workbooks', icon: '📄' },
  email: { label: 'E-mails', icon: '✉️' },
};
const KINDS: SearchKind[] = ['vendor', 'package', 'workbook', 'vendor-workbook', 'email'];
const DEBOUNCE_MS = 150;

/** Text with the searched words coloured (first four words: cyan, pastel magenta, orange, light green) and blinking slowly. */
function Marked({ text, parsed }: { text: string; parsed: ReturnType<typeof parseSearch> }) {
  return (
    <>
      {highlightParts(parsed, text).map((p, i) =>
        p.term === null || p.term > 3 ? <span key={i}>{p.text}</span> : <mark key={i} className={`search-term search-term-${p.term} text-inherit`}>{p.text}</mark>,
      )}
    </>
  );
}

/** Coloured words behind the transparent input text, so the words in the box itself are coloured too. */
function Backdrop({ value, parsed }: { value: string; parsed: ReturnType<typeof parseSearch> }) {
  const pieces = value.split(/(\s+)/);
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre px-2 text-sm text-transparent">
      <span>
        {pieces.map((piece, i) => {
          const idx = piece === 'OR' ? -1 : parsed.terms.indexOf(piece.toLowerCase());
          return idx >= 0 && idx <= 3 ? <span key={i} className={`search-term search-term-${idx}`}>{piece}</span> : <span key={i}>{piece}</span>;
        })}
      </span>
    </div>
  );
}

/** The spreadsheet's cell editor is on screen (it is hidden while the grid merely has the focus). */
function cellEditorOpen(): boolean {
  return [...document.querySelectorAll<HTMLElement>('[data-u-comp="editor"]')].some(
    (el) => !el.id && el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden',
  );
}

/**
 * True when "/" is just a character the user is typing. Inside the spreadsheet the focus always sits in a hidden editable
 * element, so there "typing" means the cell editor is open or the formula bar is in use.
 */
function isTyping(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return true;
  if (t.closest('[data-u-comp]')) return cellEditorOpen() || !!t.closest('[data-u-comp="formula-editor"]');
  return t.isContentEditable;
}

/**
 * The search bar shown on every signed-in screen. Results appear as you type; "/" jumps to the box.
 * Admins search vendors, packages, master and vendor workbooks and e-mail addresses (server side). Vendors search
 * their own workbooks. Words are ANDed; the word OR between words ORs them.
 */
export function GlobalSearch({ compact = false }: { compact?: boolean }) {
  const { state } = useAuth();
  const isAdmin = state.status === 'authenticated' && state.user.role === 'ADMIN';
  const [value, setValue] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const vendorList = useRef<Awaited<ReturnType<typeof vendorApi.list>>['workbooks'] | null>(null);
  const parsed = useMemo(() => parseSearch(value), [value]);

  // "/" moves the cursor to the search bar (unless the user is already typing somewhere).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      e.preventDefault();
      e.stopPropagation(); // the grid must not take it as the first character of a cell value
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  useClickAway(open, (t) => !!box.current?.contains(t), () => setOpen(false));

  const run = useCallback(
    async (q: string) => {
      const mine = ++seq.current;
      const p = parseSearch(q);
      if (!p.groups.length) {
        setHits([]);
        setTruncated(false);
        setBusy(false);
        setError(null);
        return;
      }
      setBusy(true);
      try {
        let found: SearchHit[];
        let more = false;
        if (isAdmin) {
          const r = await adminApi.search(q);
          found = r.hits;
          more = r.truncated;
        } else {
          vendorList.current ??= (await vendorApi.list()).workbooks;
          found = vendorList.current
            .filter((w) => matchesSearch(p, [w.code, w.name, w.fileName, w.status, w.packageCode, w.packageName].join(' \u0001 ')))
            .map((w) => ({ kind: 'vendor-workbook' as const, id: w.id, title: w.name, subtitle: `${w.code} · ${w.packageName}`, to: `/vendor/workbooks/${w.id}` }));
        }
        if (mine !== seq.current) return; // a newer keystroke superseded this answer
        setHits(found);
        setTruncated(more);
        setError(null);
        setActive(found.length ? 0 : -1);
      } catch (err) {
        if (mine !== seq.current) return;
        setHits([]);
        setError(err instanceof Error ? err.message : 'Search failed');
      } finally {
        if (mine === seq.current) setBusy(false);
      }
    },
    [isAdmin],
  );

  useEffect(() => {
    const timer = setTimeout(() => void run(value), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [value, run]);

  if (state.status !== 'authenticated') return null;

  const grouped = KINDS.map((k) => ({ kind: k, items: hits.filter((h) => h.kind === k) })).filter((g) => g.items.length);
  const flat = grouped.flatMap((g) => g.items);
  const showPanel = open && value.trim().length > 0;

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
      box.current?.querySelector<HTMLAnchorElement>(`[data-hit="${active}"]`)?.click();
    }
  };

  return (
    <div ref={box} data-testid="global-search" className={`relative ${compact ? 'w-44 focus-within:w-72' : 'w-full max-w-md'} transition-[width]`}>
      <div className="search-field relative h-8 rounded-md border border-navy-200">
        <span aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-navy-200 bg-white px-1 text-[10px] text-navy-400">/</span>
        <Backdrop value={value} parsed={parsed} />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-expanded={showPanel}
          aria-controls="global-search-results"
          aria-label="Search vendors, packages, e-mails and workbooks"
          data-testid="global-search-input"
          autoComplete="off"
          spellCheck={false}
          placeholder="Search…  ( / )"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className="relative h-full w-full bg-transparent px-2 pr-7 text-sm text-navy-900 outline-none placeholder:text-navy-400"
        />
      </div>
      {showPanel && (
        <div id="global-search-results" role="listbox" data-testid="global-search-results" className={`absolute ${compact ? 'left-0' : 'right-0'} top-9 z-50 max-h-[70vh] w-[28rem] max-w-[92vw] overflow-y-auto rounded-lg border border-navy-200 bg-white p-1 shadow-xl`}>
          {busy && !flat.length && <p className="px-3 py-2 text-sm text-navy-500">Searching…</p>}
          {error && <p role="alert" className="px-3 py-2 text-sm text-red-700">{error}</p>}
          {!busy && !error && !flat.length && <p className="px-3 py-2 text-sm text-navy-500">No matches. Words are ANDed; use OR between words for either.</p>}
          {grouped.map((g) => (
            <div key={g.kind}>
              <p className="px-2 pt-2 text-[11px] font-semibold uppercase tracking-wide text-navy-500">{KIND_LABEL[g.kind].icon} {KIND_LABEL[g.kind].label}</p>
              {g.items.map((h) => {
                const idx = flat.indexOf(h);
                return (
                  <Link key={`${h.kind}-${h.id}`} to={h.to} role="option" aria-selected={idx === active} data-hit={idx} data-plain onMouseEnter={() => setActive(idx)} onClick={() => setOpen(false)} className={`block rounded px-2 py-1.5 no-underline ${idx === active ? 'bg-orange-100' : ''}`}>
                    <span className="block truncate text-sm font-medium text-navy-900"><Marked text={h.title} parsed={parsed} /></span>
                    <span className="block truncate text-xs text-navy-500"><Marked text={h.subtitle} parsed={parsed} /></span>
                  </Link>
                );
              })}
            </div>
          ))}
          {truncated && <p className="px-3 py-1 text-xs text-navy-500">Showing the first matches of each kind: type more to narrow down.</p>}
        </div>
      )}
    </div>
  );
}
