import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { fieldText, filterRows, type FieldFilter } from '@/lib/table-filter';
import { useSort, type SortKey } from '@/lib/use-sort';
import { ColumnFilter } from './ColumnFilter';
import { SortTh } from './SortHeader';
import { useGroupedList } from './grouping';

export interface TableField<T> {
  /** The column heading; it also names the column in the "Group by" menu. */
  head: string;
  sort: (row: T) => SortKey;
  /** What the column is grouped and filtered by, when that is not the sort value (a date shows its day, a size its text). */
  text?: (row: T) => string;
}

/**
 * Sorting, grouping and filtering for a table written by hand. `th(heading)` makes a column heading with all three, `bar` goes above
 * the table, `items` are the rows to show (with group headings in between), `rows` the same rows without the groups.
 */
export function useTable<T>(table: string, all: T[], fields: ReadonlyArray<TableField<T>>) {
  const [filters, setFilters] = useState<Record<string, FieldFilter>>({});
  const byHead = new Map(fields.map((f) => [f.head, f] as const));
  const text = (head: string, row: T) => {
    const f = byHead.get(head);
    return f ? (f.text ? f.text(row) : fieldText(f.sort(row))) : '';
  };
  // A filter on a column that is no longer in the table has no effect.
  const active = Object.fromEntries(Object.entries(filters).filter(([h]) => byHead.has(h)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const kept = useMemo(() => filterRows(all, active, text), [all, filters]);
  const { sorted, toggle, ariaSort, sort } = useSort(kept, Object.fromEntries(fields.map((f) => [f.head, f.sort])));
  const grp = useGroupedList(table, sorted, fields.map((f) => [f.head, (r: T) => text(f.head, r)] as const));
  const names = Object.keys(active);
  const valuesOf = (head: string) => {
    // As in Excel: the values that are left by the filters of the other columns.
    const rest = Object.fromEntries(Object.entries(active).filter(([h]) => h !== head));
    const n = new Map<string, number>();
    for (const r of filterRows(all, rest, text)) n.set(text(head, r), (n.get(text(head, r)) ?? 0) + 1);
    return n;
  };
  return {
    /** The headings that can be sorted, grouped and filtered. */
    heads: byHead,
    rows: sorted,
    items: grp.items,
    sort,
    filtered: names.length > 0,
    headerRow: grp.headerRow,
    bar: (
      <>
        {grp.bar}
        {names.length > 0 && (
          <div role="status" data-testid="filter-bar" className="mb-1 flex flex-wrap items-center gap-2 rounded bg-orange-50 px-2 py-1 text-xs text-navy-800">
            <span>Filtered by {names.join(', ')}: {sorted.length} of {all.length} rows</span>
            <button type="button" className="underline hover:text-navy-900" onClick={() => setFilters({})}>Clear filters</button>
          </div>
        )}
      </>
    ),
    /** The "nothing here" row: says so when it is the filter that hides everything. */
    empty: (colSpan: number, message: string) =>
      sorted.length === 0 ? (
        <tr>
          <td colSpan={colSpan} className="px-3 py-5 text-center text-navy-500">{names.length && all.length ? 'No rows match the filter.' : message}</td>
        </tr>
      ) : null,
    /** `below` is shown under the heading, outside the part that sorts (e.g. a link). */
    th: (head: string, className = '', label: ReactNode = head, more: { style?: CSSProperties; colSpan?: number; plain?: boolean; below?: ReactNode; as?: 'th' | 'span' } = {}) => (
      <SortTh key={head} label={label} onSort={() => toggle(head)} ariaSort={ariaSort(head)} drag={grp.drag(head)} className={className} style={more.style} colSpan={more.colSpan} plain={more.plain} as={more.as}>
        <ColumnFilter name={head} values={() => valuesOf(head)} filter={active[head]} onChange={(f) => setFilters((all) => (f ? { ...all, [head]: f } : Object.fromEntries(Object.entries(all).filter(([h]) => h !== head))))} />
        {more.below}
      </SortTh>
    ),
  };
}
