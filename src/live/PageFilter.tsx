import { useEffect, useRef, useState } from 'react';
import { matchesSearch, parseSearch } from '@shared/search-query';
import { setPageFilterText } from './page-filter-store';

const HIDDEN = 'data-page-filtered';

/** Windows that open over the page: everything in them is always shown. What they ask to confirm must never be hidden by a filter typed before. */
const WINDOWS = '[role="dialog"], [role="alertdialog"]';

/** Rows of the tables shown on the page (not the "nothing here" rows, which span all columns, and not the rows in windows over the page). */
function rowsOf(root: ParentNode): HTMLElement[] {
  // A diagram band that holds several rows (the entries of one day) is filtered row by row, through its [data-filter-row] parts.
  return [...root.querySelectorAll<HTMLElement>('table > tbody > tr, [data-filter-row]')].filter((tr) => !tr.closest(WINDOWS) && !tr.querySelector(':scope > td[colspan], [data-filter-row]'));
}

/**
 * "Filter this page": as you type, the table rows of the page that hold none of the words are hidden (words ANDed, OR between words
 * for either). It follows the page as it loads or changes, and showing everything again is just clearing the box. Display only.
 */
export function PageFilter() {
  const [value, setValue] = useState('');
  const [counts, setCounts] = useState<{ shown: number; total: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPageFilterText(value);
    return () => setPageFilterText('');
  }, [value]);

  useEffect(() => {
    const main = document.querySelector('main');
    if (!main) return;
    const parsed = parseSearch(value);
    const on = parsed.groups.some((g) => g.length > 0);
    let frame = 0;
    const apply = () => {
      frame = 0;
      const rows = rowsOf(main);
      let shown = 0;
      for (const tr of rows) {
        const hit = !on || matchesSearch(parsed, tr.textContent ?? '');
        if (hit) {
          shown++;
          if (tr.hasAttribute(HIDDEN)) {
            tr.removeAttribute(HIDDEN);
            tr.hidden = false;
          }
        } else if (!tr.hidden) {
          tr.setAttribute(HIDDEN, '');
          tr.hidden = true;
        }
      }
      setCounts(on && rows.length ? { shown, total: rows.length } : null);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    apply();
    // Rows appear later (data arrives) or change (sorting, editing): filter them as well.
    const watcher = new MutationObserver(schedule);
    watcher.observe(main, { childList: true, subtree: true });
    return () => {
      watcher.disconnect();
      if (frame) cancelAnimationFrame(frame);
      for (const tr of main.querySelectorAll<HTMLElement>(`[${HIDDEN}]`)) {
        tr.removeAttribute(HIDDEN);
        tr.hidden = false;
      }
    };
  }, [value]);

  return (
    <div className="search-field relative h-8 w-52 shrink-0 rounded-md border border-navy-200 transition-[width] focus-within:w-72" data-testid="page-filter">
      <input
        ref={input}
        type="text"
        aria-label="Filter this page"
        data-testid="page-filter-input"
        autoComplete="off"
        spellCheck={false}
        placeholder="Filter this page"
        title="Hides the rows of this page that do not contain the words. Words are ANDed; use OR between words for either."
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setValue('')}
        className="h-full w-full bg-transparent px-2 pr-16 text-sm text-navy-900 outline-none placeholder:text-navy-400"
      />
      {value && (
        <span className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-1 text-[10px] text-navy-500">
          {counts && <span data-testid="page-filter-count">{counts.shown}/{counts.total}</span>}
          <button type="button" aria-label="Clear filter" title="Clear filter" onClick={() => { setValue(''); input.current?.focus(); }} className="px-0.5 text-xs text-navy-400 hover:text-navy-700">×</button>
        </span>
      )}
    </div>
  );
}
