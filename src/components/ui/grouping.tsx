import { useState, type DragEvent, type ReactNode } from 'react';
import type { TableGrouping } from '@/lib/table-grouping';
import { HEADER_DRAG_TYPE, useTableGrouping } from '@/lib/table-grouping';
import { allGroupIds, buildGroups, type GroupedItem } from '@shared/grouping';

/** One pastel per grouping level (1st, 2nd, 3rd …): the chip in the bar and every heading row of that level share it. */
const LEVEL_COLOURS = [
  { fill: '#cfe3fb', line: '#8db8ec' }, // blue
  { fill: '#cdeed6', line: '#7ccb93' }, // green
  { fill: '#fde7b0', line: '#e9be5c' }, // amber
  { fill: '#e3d6f7', line: '#b49ae3' }, // violet
  { fill: '#fbd5e3', line: '#e59ab9' }, // rose
  { fill: '#cdeeea', line: '#7fcfc6' }, // teal
] as const;
export const levelColour = (i: number) => LEVEL_COLOURS[i % LEVEL_COLOURS.length]!;

/** The heading being dragged right now (browsers hide the dragged data until the drop, so it is kept here). */
let dragging: { table: string; label: string } | null = null;

/** Props that make a table heading draggable into the grouping bar of the same table. Empty when grouping is off or the column cannot be grouped. */
export function headingDrag(table: string, label: string, enabled: boolean) {
  if (!enabled) return {};
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      dragging = { table, label };
      e.dataTransfer.setData(HEADER_DRAG_TYPE, label);
      e.dataTransfer.effectAllowed = 'copyMove';
    },
    onDragEnd: () => {
      dragging = null;
    },
  };
}

/**
 * The strip above a table: drop a column heading here to group the rows by it; drop more to make sub-groups. Chips show the levels
 * (click ✕ to remove one, drag a chip to change the order). A "Group by" menu does the same without dragging.
 */
export function GroupBar({ table, grouping, groupable, allIds }: { table: string; grouping: TableGrouping; groupable: string[]; allIds: string[] }) {
  const [over, setOver] = useState(false);
  const [chipDrag, setChipDrag] = useState<string | null>(null);
  if (!grouping.allowed || groupable.length === 0) return null;
  const { levels } = grouping;
  const accept = (e: DragEvent, at?: number) => {
    e.preventDefault();
    setOver(false);
    const label = chipDrag ?? (dragging && dragging.table === table ? dragging.label : null);
    setChipDrag(null);
    if (label && groupable.includes(label)) grouping.add(label, at);
  };
  const allow = (e: DragEvent) => {
    if (chipDrag || (dragging && dragging.table === table)) {
      e.preventDefault();
      setOver(true);
    }
  };
  return (
    <div
      data-testid="group-bar"
      onDragOver={allow}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => accept(e)}
      className={`mb-1 flex flex-wrap items-center gap-1.5 rounded border border-dashed px-2 py-1 text-xs ${over ? 'border-navy-500 bg-navy-50' : 'border-navy-200 text-navy-500'}`}
    >
      {levels.length === 0 ? (
        <span>Drop a column heading here to group by it</span>
      ) : (
        <span className="font-medium text-navy-600">Grouped by</span>
      )}
      {levels.map((l, i) => (
        <span key={l} className="inline-flex items-center gap-1">
          {i > 0 && <span aria-hidden="true">›</span>}
          <span
            draggable
            onDragStart={() => setChipDrag(l)}
            onDragEnd={() => setChipDrag(null)}
            onDragOver={allow}
            onDrop={(e) => accept(e, i)}
            data-testid="group-chip"
            style={{ background: levelColour(i).fill, borderColor: levelColour(i).line }}
            className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-medium text-navy-800"
          >
            {l}
            <button type="button" onClick={() => grouping.remove(l)} aria-label={`Stop grouping by ${l}`} title="Remove this level" className="text-navy-500 hover:text-navy-900">
              ✕
            </button>
          </span>
        </span>
      ))}
      <span className="ml-auto flex items-center gap-2">
        {levels.length > 0 && (
          <>
            <button type="button" className="underline hover:text-navy-900" onClick={() => grouping.foldAll(allIds)}>Collapse all</button>
            <button type="button" className="underline hover:text-navy-900" onClick={grouping.unfoldAll}>Expand all</button>
            <button type="button" className="underline hover:text-navy-900" onClick={grouping.clear}>Clear</button>
          </>
        )}
        <select
          aria-label="Group by"
          value=""
          onChange={(e) => e.target.value && grouping.add(e.target.value)}
          className="rounded border border-navy-200 bg-white px-1 py-0.5 text-xs text-navy-700"
        >
          <option value="">Group by ▾</option>
          {groupable.filter((g) => !levels.includes(g)).map((g) => (
            <option key={g} value={g}>{g}</option>
          ))}
        </select>
      </span>
    </div>
  );
}

/** A group's heading row: fold arrow, value, count. Indented by depth. */
export function GroupHeaderRow({ colSpan, depth, label, count, folded, onToggle }: { colSpan: number; depth: number; label: ReactNode; count: number; folded: boolean; onToggle: () => void }) {
  return (
    <tr data-testid="group-row" data-depth={depth} style={{ background: levelColour(depth).fill }}>
      <td colSpan={colSpan} className="px-3 py-1" style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}>
        <button type="button" onClick={onToggle} aria-expanded={!folded} className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy-800">
          <span aria-hidden="true">{folded ? '▸' : '▾'}</span>
          <span>{label}</span>
          <span className="font-normal text-navy-500">({count})</span>
        </button>
      </td>
    </tr>
  );
}

/**
 * For tables written by hand (not DataTable): feed it the already-sorted rows and the groupable columns (heading + value of a row).
 * `bar` goes above the table, `drag(heading)` into the SortTh `drag` prop, and `items` replaces the row list (see `GroupHeaderRow`).
 */
export function useGroupedList<T>(table: string, sorted: T[], cols: ReadonlyArray<readonly [string, (row: T) => unknown]>) {
  const labels = cols.map(([h]) => h);
  const grouping = useTableGrouping(table, labels);
  const fns = grouping.levels.map((h) => {
    const get = cols.find(([l]) => l === h)![1];
    return (row: T) => String(get(row) ?? '');
  });
  const items = buildGroups(sorted, fns, grouping.folded);
  return {
    grouping,
    items,
    bar: <GroupBar table={table} grouping={grouping} groupable={labels} allIds={allGroupIds(sorted, fns)} />,
    drag: (label: string) => headingDrag(table, label, grouping.allowed && labels.includes(label)),
    headerRow: (item: Extract<GroupedItem<T>, { kind: 'group' }>, colSpan: number) => (
      <GroupHeaderRow key={`g:${item.id}`} colSpan={colSpan} depth={item.depth} label={item.label} count={item.count} folded={grouping.folded.has(item.id)} onToggle={() => grouping.toggle(item.id)} />
    ),
  };
}
