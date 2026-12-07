const KEY = 'bhq.recentSearches';
const MAX = 6;

export function loadRecentSearches(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, MAX) : [];
  } catch {
    return [];
  }
}

/** Remembers a search (newest first, no duplicates, at most 6) and returns the new list. */
export function addRecentSearch(q: string): string[] {
  const text = q.trim().slice(0, 80);
  if (!text) return loadRecentSearches();
  const next = [text, ...loadRecentSearches().filter((x) => x.toLowerCase() !== text.toLowerCase())].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: just not remembered */
  }
  return next;
}

export function clearRecentSearches(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
