import { useSyncExternalStore } from 'react';

/*
 * The text typed in the header's "Filter this page" box. Pages built from tables are filtered row by row by the box itself; a page that is
 * not made of table rows (such as Flow) reads the text here and filters its own data.
 */
let text = '';
const listeners = new Set<() => void>();
export function setPageFilterText(next: string) {
  if (next === text) return;
  text = next;
  listeners.forEach((l) => l());
}
export function usePageFilterText(): string {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => text,
    () => '',
  );
}
