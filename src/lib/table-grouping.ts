import { useCallback, useState } from 'react';
import { addLevel, removeLevel } from '@shared/grouping';
import { useAppSettings } from './app-settings';

/** What a dragged heading carries, so a heading can only be dropped on the bar of its own table. */
export const HEADER_DRAG_TYPE = 'application/x-bhq-table-heading';

const storeKey = (tableKey: string) => `bhq.grouping.${tableKey}`;
/** Headings that were renamed: a grouping saved under the old name still works. */
const RENAMED: Record<string, string> = { What: 'What it is', Page: 'Page it came from' };
function load(tableKey: string, headers: readonly string[]): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(storeKey(tableKey)) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.flatMap((x) => (typeof x !== 'string' ? [] : headers.includes(x) ? [x] : headers.includes(RENAMED[x] ?? '') ? [RENAMED[x]!] : [])) : [];
  } catch {
    return [];
  }
}

export interface TableGrouping {
  allowed: boolean;
  /** Headings the rows are grouped by, outermost first. */
  levels: string[];
  folded: Set<string>;
  add: (label: string, at?: number) => void;
  remove: (label: string) => void;
  clear: () => void;
  toggle: (groupId: string) => void;
  foldAll: (ids: string[]) => void;
  unfoldAll: () => void;
}

/** Grouping state of one table: the chosen headings (remembered on this browser) and which groups are folded. `tableKey` names the table. */
export function useTableGrouping(tableKey: string, headers: readonly string[]): TableGrouping {
  const { allowGrouping } = useAppSettings();
  const [levels, setLevels] = useState<string[]>(() => load(tableKey, headers));
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const save = useCallback(
    (next: string[]) => {
      setLevels(next);
      setFolded(new Set());
      try {
        if (next.length) localStorage.setItem(storeKey(tableKey), JSON.stringify(next));
        else localStorage.removeItem(storeKey(tableKey));
      } catch {
        /* grouping still works; it is just not remembered */
      }
    },
    [tableKey],
  );
  return {
    allowed: allowGrouping,
    // A heading that no longer exists in the table (or grouping switched off in Config) simply has no effect.
    levels: allowGrouping ? levels.filter((l) => headers.includes(l)) : [],
    folded,
    add: (label, at) => save(addLevel(levels, label, at)),
    remove: (label) => save(removeLevel(levels, label)),
    clear: () => save([]),
    toggle: (id) =>
      setFolded((f) => {
        const n = new Set(f);
        if (!n.delete(id)) n.add(id);
        return n;
      }),
    foldAll: (ids) => setFolded(new Set(ids)),
    unfoldAll: () => setFolded(new Set()),
  };
}
