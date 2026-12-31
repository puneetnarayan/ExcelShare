import type { ReactNode } from 'react';
import type { SortKey } from '@/lib/use-sort';
import { fieldText } from '@/lib/table-filter';
import { useTable, type TableField } from './use-table';
import { FlowTable, type FlowLayout } from './FlowTable';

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

export function DataTable<T>({ columns, rows, rowKey, empty = 'No records', tableKey, flow }: { /** Show the rows as a diagram of connected boxes in place of the table. Sorting, filters and groups are shared by both. */ flow?: FlowLayout<T> | null; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; empty?: string; tableKey?: string }) {
  const fields = columns.flatMap((c): TableField<T>[] => {
    const sort = accessorOf(c, rows[0]);
    if (!sort) return [];
    return [{
      head: c.header,
      sort,
      // Grouped and filtered by what the cell shows, when that is plain text (a date by its day).
      text: (row) => {
        const v = sort(row), day = fieldText(v), shown = c.cell(row);
        return day !== String(v ?? '') || (typeof shown !== 'string' && typeof shown !== 'number') ? day : String(shown);
      },
    }];
  });
  const usable = new Set(fields.map((f) => f.head));
  const t = useTable(tableKey ?? columns.map((c) => c.header).join('|'), rows, fields);
  if (flow) return <FlowTable t={t} layout={flow} rowKey={rowKey} empty={empty} cell={(head, row) => columns.find((c) => c.header === head)?.cell(row)} />;
  return (
    <div className="overflow-x-auto">
      {t.bar}
      <table className="w-full text-left text-sm">
        <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase tracking-wide text-navy-600">
          <tr>
            {columns.map((c) =>
              usable.has(c.header) ? (
                t.th(c.header, `px-3 py-1.5 ${c.className ?? ''}`)
              ) : (
                <th key={c.header} scope="col" className={`px-3 py-1.5 font-semibold ${c.className ?? ''}`}>
                  {c.header}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-navy-100">
          {t.empty(columns.length, empty)}
          {t.items.map((item) =>
            item.kind === 'group' ? (
              t.headerRow(item, columns.length)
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
