import { useRef, useState } from 'react';

/**
 * A dropdown that opens as soon as the pointer is over it and closes shortly after the pointer leaves.
 * Click or Enter/Space still toggles it, and the arrow keys + Escape work, so keyboard and touch users are not left out.
 */
export function HoverSelect<T extends string | number>({ value, options, onChange, label, testId, className = '' }: {
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
  label: string;
  testId?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = () => { clearTimeout(timer.current); setOpen(true); };
  const hide = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(false), 150); };
  const pick = (v: T) => { onChange(v); setOpen(false); };
  return (
    <span className={`relative inline-block ${className}`} onMouseEnter={show} onMouseLeave={hide}>
      <button
        type="button"
        data-testid={testId}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${value}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const i = options.indexOf(value);
            const n = options[Math.min(options.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]!;
            onChange(n);
          }
        }}
        className="min-w-12 rounded border border-navy-200 bg-white px-2 py-0.5 text-left"
      >
        {value} <span aria-hidden="true" className="text-[10px]">▾</span>
      </button>
      {open && (
        <ul role="listbox" aria-label={label} className="absolute left-0 top-full z-50 min-w-full rounded border border-navy-200 bg-white py-0.5 shadow-lg">
          {options.map((o) => (
            <li key={o} role="option" aria-selected={o === value} data-testid={testId ? `${testId}-${o}` : undefined} onClick={() => pick(o)} className={`cursor-pointer px-2 py-0.5 hover:bg-orange-100 ${o === value ? 'font-semibold' : ''}`}>
              {o}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
