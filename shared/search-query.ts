/**
 * Search-box query language, shared by the server (what to return) and the UI (what to colour).
 *  - Words separated by spaces are ANDed:  "abb plc"      -> must contain both.
 *  - The word OR (any case: OR, or, Or) means either side: "abb OR siemens", "abb plc OR siemens".
 *    AND binds tighter than OR, so "a b OR c" is (a AND b) OR c.
 *  - Matching is case-insensitive "contains".
 */
export interface ParsedSearch {
  /** OR of ANDs, each term lower-cased. */
  groups: string[][];
  /** Distinct terms in the order typed (used to colour the first four). */
  terms: string[];
}

export const MAX_SEARCH_LENGTH = 200;

export function parseSearch(raw: string): ParsedSearch {
  const words = raw.slice(0, MAX_SEARCH_LENGTH).split(/\s+/).filter(Boolean);
  const groups: string[][] = [[]];
  const terms: string[] = [];
  for (const w of words) {
    if (w.toUpperCase() === 'OR') {
      if (groups[groups.length - 1]!.length) groups.push([]);
      continue;
    }
    const t = w.toLowerCase();
    groups[groups.length - 1]!.push(t);
    if (!terms.includes(t)) terms.push(t);
  }
  return { groups: groups.filter((g) => g.length), terms };
}

/** True when the (lower-cased) text satisfies the query. An empty query matches nothing. */
export function matchesSearch(parsed: ParsedSearch, haystack: string): boolean {
  const h = haystack.toLowerCase();
  return parsed.groups.some((g) => g.every((t) => h.includes(t)));
}

/** Splits text into plain and matched pieces; `term` is the index into `parsed.terms` of the matching word. */
export function highlightParts(parsed: ParsedSearch, text: string): { text: string; term: number | null }[] {
  if (!parsed.terms.length || !text) return [{ text, term: null }];
  const lower = text.toLowerCase();
  const marks = new Array<number>(text.length).fill(-1);
  parsed.terms.forEach((t, idx) => {
    for (let at = lower.indexOf(t); at !== -1; at = lower.indexOf(t, at + 1)) {
      for (let i = at; i < at + t.length; i++) if (marks[i] === -1) marks[i] = idx;
    }
  });
  const parts: { text: string; term: number | null }[] = [];
  for (let i = 0; i < text.length; i++) {
    const term = marks[i] === -1 ? null : marks[i]!;
    const last = parts[parts.length - 1];
    if (last && last.term === term) last.text += text[i];
    else parts.push({ text: text[i]!, term });
  }
  return parts;
}

export type SearchKind = 'vendor' | 'package' | 'workbook' | 'vendor-workbook' | 'email';

export interface SearchHit {
  kind: SearchKind;
  id: string;
  title: string;
  subtitle: string;
  /** In-app path the hit opens. */
  to: string;
  /** Table columns of the Search page, in the order of SEARCH_COLUMNS[kind]. */
  fields: string[];
}
/** Column headings of the Search page tables (the first column is the link). */
export const SEARCH_COLUMNS: Record<SearchKind, string[]> = {
  vendor: ['Name', 'Code', 'Contact e-mail', 'Phone', 'Status', 'Workbooks'],
  package: ['Name', 'Code', 'Description', 'Master workbooks'],
  workbook: ['Name', 'Code', 'Package', 'Status', 'Version'],
  'vendor-workbook': ['Name', 'Code', 'Vendor', 'Master workbook', 'Status'],
  email: ['E-mail', 'Used as'],
};
export const SEARCH_LABEL: Record<SearchKind, string> = {
  vendor: 'Vendors',
  package: 'Packages',
  workbook: 'Master workbooks',
  'vendor-workbook': 'Vendor workbooks',
  email: 'E-mails',
};
export interface SearchResponse {
  hits: SearchHit[];
  /** True when more matched than were returned. */
  truncated: boolean;
}
