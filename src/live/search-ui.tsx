import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { highlightParts, matchesSearch, parseSearch, type ParsedSearch, type SearchHit } from '@shared/search-query';
import { useAuth } from '@/auth/AuthContext';
import { adminApi } from '@/lib/admin-api';
import { vendorApi } from './vendor-api';

/** Text with the searched words coloured (first four words: cyan, pastel magenta, orange, light green) and blinking slowly. */
export function Marked({ text, parsed }: { text: string; parsed: ParsedSearch }) {
  return (
    <>
      {highlightParts(parsed, text).map((p, i) =>
        p.term === null || p.term > 3 ? <span key={i}>{p.text}</span> : <mark key={i} className={`search-term search-term-${p.term} text-inherit`}>{p.text}</mark>,
      )}
    </>
  );
}

/** Coloured words behind the transparent input text, so the words in the box itself are coloured too. */
function Backdrop({ value, parsed }: { value: string; parsed: ParsedSearch }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre px-2 text-sm text-transparent">
      <span>
        {value.split(/(\s+)/).map((piece, i) => {
          const idx = piece === 'OR' ? -1 : parsed.terms.indexOf(piece.toLowerCase());
          return idx >= 0 && idx <= 3 ? <span key={i} className={`search-term search-term-${idx}`}>{piece}</span> : <span key={i}>{piece}</span>;
        })}
      </span>
    </div>
  );
}

/** The search text box: pastel yellow while the cursor is in it, typed words coloured. */
export function SearchField({
  value,
  onChange,
  inputRef,
  onKeyDown,
  onFocus,
  autoFocus,
  large = false,
  controls,
  expanded,
}: {
  value: string;
  onChange: (v: string) => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onFocus?: () => void;
  autoFocus?: boolean;
  large?: boolean;
  controls?: string;
  expanded?: boolean;
}) {
  const parsed = useMemo(() => parseSearch(value), [value]);
  return (
    <div className={`search-field relative rounded-md border border-navy-200 ${large ? 'h-11 [&_div]:text-base' : 'h-8'}`}>
      <span aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-navy-200 bg-white px-1 text-[10px] text-navy-400">/</span>
      <Backdrop value={value} parsed={parsed} />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={expanded ?? false}
        aria-controls={controls}
        aria-label="Search vendors, packages, e-mails and workbooks"
        data-testid="global-search-input"
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        placeholder="Search…  ( / )"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        className={`relative h-full w-full bg-transparent px-2 pr-7 text-navy-900 outline-none placeholder:text-navy-400 ${large ? 'text-base' : 'text-sm'}`}
      />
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
 * True when a key is just a character the user is typing. Inside the spreadsheet the focus always sits in a hidden
 * editable element, so there "typing" means the cell editor is open or the formula bar is in use.
 */
export function isTyping(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return true;
  if (t.closest('[data-u-comp]')) return cellEditorOpen() || !!t.closest('[data-u-comp="formula-editor"]');
  return t.isContentEditable;
}

/** "/" moves the cursor to the given search box (unless the user is typing somewhere). */
export function useSlashFocus(input: React.RefObject<HTMLInputElement | null>): void {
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
  }, [input]);
}

export interface SearchState {
  hits: SearchHit[];
  truncated: boolean;
  busy: boolean;
  error: string | null;
}

/**
 * Live results for the text typed so far (150 ms after the last keystroke). Admins ask the server; a vendor filters their
 * own workbooks in the browser. `full` asks for the long lists the Search page shows.
 */
export function useSearchResults(value: string, full = false): SearchState {
  const { state } = useAuth();
  const isAdmin = state.status === 'authenticated' && state.user.role === 'ADMIN';
  const vendorName = state.status === 'authenticated' ? state.user.vendor?.name ?? '' : '';
  const [result, setResult] = useState<SearchState>({ hits: [], truncated: false, busy: false, error: null });
  const seq = useRef(0);
  const vendorList = useRef<Awaited<ReturnType<typeof vendorApi.list>>['workbooks'] | null>(null);

  const run = useCallback(
    async (q: string) => {
      const mine = ++seq.current;
      const p = parseSearch(q);
      if (!p.groups.length) {
        setResult({ hits: [], truncated: false, busy: false, error: null });
        return;
      }
      setResult((r) => ({ ...r, busy: true }));
      try {
        let hits: SearchHit[];
        let truncated = false;
        if (isAdmin) {
          const r = await adminApi.search(q, full);
          hits = r.hits;
          truncated = r.truncated;
        } else {
          vendorList.current ??= (await vendorApi.list()).workbooks;
          hits = vendorList.current
            .filter((w) => matchesSearch(p, [w.code, w.name, w.fileName, w.status, w.packageCode, w.packageName].join(' \u0001 ')))
            .map((w) => ({ kind: 'vendor-workbook' as const, id: w.id, title: w.name, subtitle: `${w.code} · ${w.packageName}`, to: `/vendor/workbooks/${w.id}`, fields: [w.name, w.code, vendorName, w.packageName, w.status] }));
        }
        if (mine === seq.current) setResult({ hits, truncated, busy: false, error: null }); // a newer keystroke supersedes older answers
      } catch (err) {
        if (mine === seq.current) setResult({ hits: [], truncated: false, busy: false, error: err instanceof Error ? err.message : 'Search failed' });
      }
    },
    [isAdmin, full, vendorName],
  );

  useEffect(() => {
    const timer = setTimeout(() => void run(value), 150);
    return () => clearTimeout(timer);
  }, [value, run]);

  return result;
}
