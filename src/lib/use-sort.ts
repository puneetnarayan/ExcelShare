import { useMemo, useState } from 'react';

export type SortKey = string | number | null | undefined;
export interface SortState { key: string; dir: 'asc' | 'desc' }

/** Compare two header values: numbers numerically, text naturally and case-blind, empty values last. */
export function compareValues(a: SortKey, b: SortKey): number {
  const ea = a === null || a === undefined || a === '';
  const eb = b === null || b === undefined || b === '';
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/** Header-click sorting: click once for ascending, again for descending, a third time to return to the original order. */
export function useSort<T>(rows: T[], accessors: Record<string, (row: T) => SortKey>) {
  const [sort, setSort] = useState<SortState | null>(null);
  const sorted = useMemo(() => {
    const get = sort ? accessors[sort.key] : undefined;
    if (!sort || !get) return rows;
    const sign = sort.dir === 'asc' ? 1 : -1;
    // Empty values stay last in both directions.
    return [...rows].sort((x, y) => {
      const a = get(x), b = get(y);
      const ea = a === null || a === undefined || a === '';
      const eb = b === null || b === undefined || b === '';
      if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
      return sign * compareValues(a, b);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);
  const toggle = (key: string) => setSort((s) => (!s || s.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : null));
  const ariaSort = (key: string): 'ascending' | 'descending' | 'none' => (sort?.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
  return { sorted, toggle, ariaSort, sort };
}
