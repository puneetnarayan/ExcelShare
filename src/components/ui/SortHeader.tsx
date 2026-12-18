import type { HTMLAttributes, ReactNode } from 'react';

/** A table header cell that sorts when clicked (ascending, then descending, then original order). */
export function SortTh({ label, onSort, ariaSort, className = '', children, drag }: { label: ReactNode; onSort: () => void; ariaSort: 'ascending' | 'descending' | 'none'; className?: string; children?: ReactNode; drag?: HTMLAttributes<HTMLElement> }) {
  return (
    <th scope="col" aria-sort={ariaSort} className={className}>
      <button type="button" onClick={onSort} {...drag} className="inline-flex items-center gap-1 font-semibold uppercase hover:text-navy-900" title={drag?.draggable ? "Click to sort · drag to the bar above to group" : "Click to sort"}>
        {label}
        <span aria-hidden="true" className={ariaSort === 'none' ? 'text-navy-300' : 'text-navy-800'}>{ariaSort === 'ascending' ? '▲' : ariaSort === 'descending' ? '▼' : '↕'}</span>
      </button>
      {children}
    </th>
  );
}
