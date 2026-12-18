/*
 * Grouping of table rows by one or more columns (drag a heading into the bar above the table). Pure, so it can be tested; the screen parts
 * are in src/components/ui/grouping.tsx.
 */

export const BLANK_GROUP = '(blank)';
const SEP = '\u0001';

export interface GroupRow {
  kind: 'group';
  /** Stable id of the group (its values from the top level down); used to remember folded groups. */
  id: string;
  depth: number;
  label: string;
  /** Rows beneath it, sub-groups included. */
  count: number;
}
export interface DataRow<T> {
  kind: 'row';
  row: T;
  /** How deep the row sits (number of group levels above it). */
  depth: number;
}
export type GroupedItem<T> = GroupRow | DataRow<T>;

/**
 * Rows in the order given, grouped by each level in turn. Groups appear in the order their value is first met, so the table's own sort
 * order decides the order of the groups and of the rows inside them. Folded groups show their header only.
 */
export function buildGroups<T>(rows: readonly T[], levels: readonly ((row: T) => string)[], folded: ReadonlySet<string> = new Set()): GroupedItem<T>[] {
  if (levels.length === 0) return rows.map((row) => ({ kind: 'row', row, depth: 0 }));
  const out: GroupedItem<T>[] = [];
  const walk = (part: readonly T[], depth: number, parent: string) => {
    if (depth === levels.length) {
      for (const row of part) out.push({ kind: 'row', row, depth });
      return;
    }
    const by = new Map<string, T[]>();
    for (const row of part) {
      const v = (levels[depth]!(row) ?? '').trim() || BLANK_GROUP;
      const bucket = by.get(v);
      if (bucket) bucket.push(row);
      else by.set(v, [row]);
    }
    for (const [label, bucket] of by) {
      const id = parent ? `${parent}${SEP}${label}` : label;
      out.push({ kind: 'group', id, depth, label, count: bucket.length });
      if (!folded.has(id)) walk(bucket, depth + 1, id);
    }
  };
  walk(rows, 0, '');
  return out;
}

/** The ids of every group, for "collapse all". */
export function allGroupIds<T>(rows: readonly T[], levels: readonly ((row: T) => string)[]): string[] {
  return buildGroups(rows, levels).flatMap((i) => (i.kind === 'group' ? [i.id] : []));
}

/** Adds a level (a column that is already grouped by moves to the new position instead); `at` counts from 0. */
export function addLevel(levels: readonly string[], label: string, at: number = levels.length): string[] {
  const rest = levels.filter((l) => l !== label);
  const i = Math.max(0, Math.min(at, rest.length));
  return [...rest.slice(0, i), label, ...rest.slice(i)];
}
export const removeLevel = (levels: readonly string[], label: string): string[] => levels.filter((l) => l !== label);
