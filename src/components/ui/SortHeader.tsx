import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';

/** A table header cell that sorts when clicked (ascending, then descending, then original order). */
export function SortTh({ label, onSort, ariaSort, className = '', children, drag, style, colSpan, plain, as: Tag = 'th' }: { /** The diagrams have their headings outside a table. */ as?: 'th' | 'span'; label: ReactNode; onSort: () => void; ariaSort: 'ascending' | 'descending' | 'none'; className?: string; children?: ReactNode; drag?: HTMLAttributes<HTMLElement>; style?: CSSProperties; colSpan?: number; /** The heading keeps its own capitals. */ plain?: boolean }) {
  return (
    <Tag {...(Tag === 'th' ? { scope: 'col', colSpan, 'aria-sort': ariaSort } : { 'data-sort': ariaSort })} style={style} className={className}>
      <button type="button" onClick={onSort} {...drag} className={`inline-flex items-center gap-1 font-semibold hover:text-navy-900 ${plain ? 'text-left' : 'uppercase'}`} title={drag?.draggable ? "Click to sort · drag to the bar above to group" : "Click to sort"}>
        {label}
        <span aria-hidden="true" className={ariaSort === 'none' ? 'text-navy-300' : 'text-navy-800'}>{ariaSort === 'ascending' ? '▲' : ariaSort === 'descending' ? '▼' : '↕'}</span>
      </button>
      {children}
    </Tag>
  );
}
