import { formatDateOnly } from '../../shared/format-datetime';
import type { SortKey } from './use-sort';

/** What a value is grouped and filtered by: a stored date and time shows its day, everything else as it is. */
export const fieldText = (v: SortKey): string => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v) ? formatDateOnly(v) : String(v ?? ''));

/** The filter on one column: the text a value must contain, and the values that are unticked. */
export interface FieldFilter {
  contains: string;
  off: Set<string>;
}

/** Keeps the rows that pass the filter of every column. `text` gives what a row shows in a column. */
export function filterRows<T>(rows: T[], filters: Record<string, FieldFilter>, text: (field: string, row: T) => string): T[] {
  const on = Object.entries(filters);
  if (!on.length) return rows;
  return rows.filter((r) =>
    on.every(([field, f]) => {
      const v = text(field, r);
      return !f.off.has(v) && v.toLowerCase().includes(f.contains.trim().toLowerCase());
    }),
  );
}
