import { beforeEach, describe, expect, it } from 'vitest';
import { addRecentSearch, clearRecentSearches, loadRecentSearches } from '../src/lib/recent-searches.js';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  } as Storage;
});

describe('recent searches', () => {
  it('keeps the newest first, without duplicates, at most 6', () => {
    for (const q of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) addRecentSearch(q);
    addRecentSearch('D');
    expect(loadRecentSearches()).toEqual(['D', 'g', 'f', 'e', 'c', 'b']);
  });
  it('ignores blanks and can be cleared', () => {
    addRecentSearch('   ');
    expect(loadRecentSearches()).toEqual([]);
    addRecentSearch('abb');
    clearRecentSearches();
    expect(loadRecentSearches()).toEqual([]);
  });
});
