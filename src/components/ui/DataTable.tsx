import type { ReactNode } from 'react';
import { useSort, type SortKey } from '@/lib/use-sort';
import { SortTh } from './SortHeader';
import { GroupBar, GroupHeaderRow, headingDrag } from './grouping';
import { useTableGrouping } from '@/lib/table-grouping';
import { allGroupIds, buildGroups } from '@shared/grouping';

export interface Column<T> {
  header: string;
  cell: (row: T) => ReactNode;
  className?: string;
  /** What to sort this column by. Defaults to the cell's own text/number; columns that show buttons only are not sortable. */
  sort?: (row: T) => SortKey;
  /** Set to false to switch sorting off for this column (e.g. an Actions column). */
  sortable?: boolean;
}

function accessorOf<T>(c: Column<T>, probe: T | undefined): ((row: T) => SortKey) | null {
  if (c.sortable === false || !c.header) return null;
  if (c.sort) return c.sort;
  // Without an explicit accessor only plain text / number columns can be sorted.
  if (probe === undefined) return null;
  const sample = c.cell(probe);
  if (typeof sample !== 'string' && typeof sample !== 'number') return null;
  return (row) => {
    const v = c.cell(row);
    return typeof v === 'string' || typeof v === 'number' ? v : undefined;
  };
}

export function DataTable<T>({ columns, rows, rowKey, empty = 'No records', tableKey }: { columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; empty?: string; tableKey?: string }) {
  const accessors = Object.fromEntries(columns.flatMap((c) => { const a = accessorOf(c, rows[0]); return a ? [[c.header, a] as const] : []; }));
  const { sorted, toggle, ariaSort } = useSort(rows, accessors);
  const table = tableKey ?? columns.map((c) => c.header).join('|');
  const groupable = columns.filter((c) => accessors[c.header]).map((c) => c.header);
  const grouping = useTableGrouping(table, groupable);
  const levelFns = grouping.levels.map((h) => (row: T) => String(accessors[h]?.(row) ?? ''));
  const items = buildGroups(sorted, levelFns, grouping.folded);
  return (
    <div className="overflow-x-auto">
      <GroupBar table={table} grouping={grouping} groupable={groupable} allIds={allGroupIds(sorted, levelFns)} />
      <table className="w-full text-left text-sm">
        <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase tracking-wide text-navy-600">
          <tr>
            {columns.map((c) =>
              accessors[c.header] ? (
                <SortTh key={c.header} label={c.header} onSort={() => toggle(c.header)} ariaSort={ariaSort(c.header)} drag={headingDrag(table, c.header, grouping.allowed)} className={`px-3 py-1.5 ${c.className ?? ''}`} />
              ) : (
                <th key={c.header} scope="col" className={`px-3 py-1.5 font-semibold ${c.className ?? ''}`}>
                  {c.header}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-navy-100">
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-5 text-center text-navy-500">
                {empty}
              </td>
            </tr>
          )}
          {items.map((item) =>
            item.kind === 'group' ? (
              <GroupHeaderRow key={`g:${item.id}`} colSpan={columns.length} depth={item.depth} label={item.label} count={item.count} folded={grouping.folded.has(item.id)} onToggle={() => grouping.toggle(item.id)} />
            ) : (
            <tr key={rowKey(item.row)} className="hover:bg-navy-50/50">
              {columns.map((c) => (
                <td key={c.header} className={`px-3 py-1.5 align-middle ${c.className ?? ''}`}>
                  {c.cell(item.row)}
                </td>
              ))}
            </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}
