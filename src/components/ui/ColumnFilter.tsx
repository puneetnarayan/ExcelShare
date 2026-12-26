import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { compareValues } from '@/lib/use-sort';
import type { FieldFilter } from '@/lib/table-filter';

const MAX_SHOWN = 300;
const WIDTH = 256;

/** The small funnel in a column heading: type to keep the rows containing a text, or untick values to hide them (like the filter in Excel). */
export function ColumnFilter({ name, values, filter, onChange }: { name: string; values: () => Map<string, number>; filter: FieldFilter | undefined; onChange: (f: FieldFilter | null) => void }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const open = at !== null;
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const t = e.target as Node | null;
      if (t && (box.current?.contains(t) || button.current?.contains(t))) return;
      setAt(null);
    };
    // Captured, so that Escape closes only this list and not the window the table is in.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setAt(null);
      button.current?.focus();
    };
    document.addEventListener('mousedown', outside, true);
    window.addEventListener('scroll', outside, true);
    window.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      window.removeEventListener('scroll', outside, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);

  const contains = filter?.contains ?? '';
  const off = filter?.off ?? new Set<string>();
  const change = (next: FieldFilter) => onChange(next.contains || next.off.size ? next : null);
  const list = open ? [...values()].sort((a, b) => compareValues(a[0], b[0])) : [];
  const q = contains.trim().toLowerCase();
  const matching = q ? list.filter(([v]) => v.toLowerCase().includes(q)) : list;
  const setOff = (vals: string[], hide: boolean) => {
    const n = new Set(off);
    for (const v of vals) if (hide) n.add(v); else n.delete(v);
    change({ contains, off: n });
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={`Filter ${name}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={filter ? `Filter on ${name} is on` : `Filter ${name}`}
        data-testid="column-filter"
        data-field={name}
        data-active={filter ? 'true' : undefined}
        className={`ml-1 inline-flex size-4 items-center justify-center rounded align-middle ${filter ? 'bg-orange-500 text-white' : 'text-navy-300 hover:bg-navy-100 hover:text-navy-900'}`}
        onClick={() => {
          if (open) return setAt(null);
          const r = button.current!.getBoundingClientRect();
          setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)), top: Math.max(8, Math.min(r.bottom + 4, window.innerHeight - 340)) });
        }}
      >
        <svg viewBox="0 0 16 16" width="10" height="10" fill="currentColor" aria-hidden="true"><path d="M1 2h14L9.5 8.5V14l-3-1.8V8.5z" /></svg>
      </button>
      {at &&
        createPortal(
          <div ref={box} role="dialog" aria-label={`Filter ${name}`} data-testid="filter-box" style={{ left: at.left, top: at.top, width: WIDTH }} className="fixed z-[80] rounded-md border border-navy-200 bg-white p-2 text-xs normal-case text-navy-800 shadow-xl">
            <input autoFocus aria-label={`${name} contains`} data-testid="filter-text" placeholder="Contains…" value={contains} onChange={(e) => change({ contains: e.target.value, off })} className="h-7 w-full rounded border border-navy-200 px-2" />
            <div className="my-1.5 flex gap-3">
              <button type="button" className="underline hover:text-navy-900" onClick={() => setOff(matching.map(([v]) => v), false)}>Tick all</button>
              <button type="button" className="underline hover:text-navy-900" data-testid="filter-none" onClick={() => setOff(matching.map(([v]) => v), true)}>Untick all</button>
              <button type="button" className="ml-auto underline hover:text-navy-900" data-testid="filter-clear" onClick={() => onChange(null)}>Clear filter</button>
            </div>
            <ul className="max-h-56 space-y-0.5 overflow-y-auto border-t border-navy-100 pt-1">
              {matching.slice(0, MAX_SHOWN).map(([v, n]) => (
                <li key={v}>
                  <label className="flex cursor-pointer items-start gap-1.5 rounded px-1 py-0.5 hover:bg-orange-50">
                    <input type="checkbox" className="mt-0.5" checked={!off.has(v)} onChange={(e) => setOff([v], !e.target.checked)} />
                    <span className="min-w-0 flex-1 break-words">{v || '(empty)'}</span>
                    <span className="text-navy-400">{n}</span>
                  </label>
                </li>
              ))}
              {matching.length === 0 && <li className="px-1 py-1 text-navy-500">Nothing matches.</li>}
              {matching.length > MAX_SHOWN && <li className="px-1 py-1 text-navy-500">The first {MAX_SHOWN} of {matching.length} values are listed: type above to narrow down.</li>}
            </ul>
          </div>,
          document.body,
        )}
    </>
  );
}
