import { shiftFormula, type SheetMap } from '../../shared/formula-shift.js';
import type { DocCell, DocColumn, DocRow, SheetConfig } from '../../shared/sheet-document.js';
import type { ImportedSheet } from './sheet/xlsx-import.js';

/*
 * Flow: a dropped file holds a worksheet whose name exists already. This compares the two:
 *   same rows and columns      -> the worksheet can be replaced (ids, and with them every comment, stay)
 *   rows or columns changed    -> a new worksheet is needed; the rows that are the same are listed in pairs, so their comments can be copied
 * Comment columns are never compared: those of the app always win, those in the file are left out.
 */

/** What is needed of a stored worksheet document (the master's, or one vendor's). */
export interface StoredSheet {
  columns: DocColumn[];
  rows: DocRow[];
  cells: DocCell[];
  styles: Record<string, unknown>;
  config: SheetConfig;
  images?: { id: string; col: number }[];
}
export interface SheetChange {
  change: 'Added' | 'Deleted' | 'Moved';
  what: 'row' | 'column';
  /** 1-based: in the new file for an added one, in the existing worksheet for a deleted one. */
  at: number;
  text: string;
}
export interface SheetComparison {
  sameRows: boolean;
  sameColumns: boolean;
  /** Cells (of rows and columns in both) whose text or formula differs. */
  cells: number;
  changes: SheetChange[];
  /** [row in the existing worksheet, row in the file], counted from 0. */
  rowPairs: [number, number][];
  /** [column in the existing worksheet, column in the file], counted from 0. */
  colPairs: [number, number][];
  /** Paired rows that are not empty. */
  keptRows: number;
}

const isComment = (c: DocColumn) => !!(c.adminReview || c.vendorComment);
/** A date kept as text (2026-12-04) equals the same date as Excel stores it (a day number). */
const dayNumber = (t: string) => (/^\d{4}-\d\d-\d\d$/.test(t) && !Number.isNaN(Date.parse(t)) ? String(Date.parse(t) / 86_400_000 + 25_569) : t);
const textOf = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'boolean' ? String(Number(v)) : dayNumber(String(v).replace(/\r\n?/g, '\n').trim()));
const formulaOf = (f: string | null | undefined): string => (f ?? '').replace(/^=/, '').replace(/\s+/g, '').toUpperCase();
const at = (r: number, c: number) => `${r}|${c}`;

// ------------------------------------------------------------------ comment columns in the file
/** "JSW comments" + date line, as the app writes the heading of a comment column into a downloaded file ("dt:" may be empty). */
const HEADING = /^(.{1,80}?)\s*\bdt\b\s*:(.*)$/is;

/** The places of the app's comment columns in a worksheet of the file. `titles`: headings known to be comment columns ("JSW comments"). */
export function commentColumnsIn(doc: Pick<StoredSheet, 'cells'>, titles: string[]): number[] {
  const known = new Set(titles.map((t) => t.trim().toLowerCase()));
  const found = new Set<number>();
  for (const c of doc.cells) {
    if (c.r !== 0 || typeof c.v !== 'string') continue; // the app writes the heading in the first row
    const title = HEADING.exec(c.v.trim())?.[1]?.trim().toLowerCase();
    if (title && (known.has(title) || /\bcomments?$/.test(title))) found.add(c.c);
  }
  return [...found].sort((a, b) => a - b);
}

/** Merged cells after columns moved or went away: cut to the columns that are still next to each other. */
function moveMerges(merges: SheetConfig['merges'], to: (number | null | undefined)[]): SheetConfig['merges'] {
  return merges.flatMap((m) => {
    const run: number[] = [];
    for (let c = m.c1; c <= m.c2; c++) {
      const n = to[c];
      if (n === null || n === undefined) continue;
      if (run.length && n !== run[run.length - 1]! + 1) break;
      run.push(n);
    }
    if (!run.length || (run.length === 1 && m.r1 === m.r2)) return [];
    return [{ r1: m.r1, r2: m.r2, c1: run[0]!, c2: run[run.length - 1]! }];
  });
}
const sameRowsMap = (rows: number): SheetMap['rows'] => ({ to: Array.from({ length: rows }, (_, i) => i), size: rows });
function moveFormula(f: string, cols: (number | null)[], size: number, rows: number): string | null {
  if (cols.every((x, i) => x === i)) return f;
  const map: SheetMap = { rows: sameRowsMap(rows), cols: { to: cols, size } };
  return shiftFormula(f, (sheet) => (sheet === null ? map : undefined));
}

/** The worksheet of the file without its comment columns, and without the padlock signs that downloaded files have in their headings. */
export function withoutComments(s: ImportedSheet, titles: string[]): { sheet: ImportedSheet; left: number } {
  const d = s.doc;
  const gone = new Set(commentColumnsIn(d, titles));
  const styles = Object.fromEntries(
    Object.entries(d.styles).map(([k, st]) => {
      const pattern = (st as { n?: { pattern?: string } | null }).n?.pattern;
      if (!pattern || !/[\u{1F512}\u{1F513}]/u.test(pattern)) return [k, st];
      const { n: _lock, ...rest } = st as Record<string, unknown>;
      void _lock;
      return [k, rest];
    }),
  ) as typeof d.styles;
  if (!gone.size) return { sheet: { ...s, doc: { ...d, styles } }, left: 0 };
  let next = 0;
  const to = d.columns.map((_, c) => (gone.has(c) ? null : next++));
  const cells = d.cells.flatMap((c) => {
    const n = to[c.c];
    if (n === null || n === undefined) return [];
    const { f, ...rest } = c;
    const moved = f ? moveFormula(f, to, next, d.rows.length) : null;
    return [{ ...rest, c: n, ...(moved ? { f: moved } : {}) }];
  });
  const sheet: ImportedSheet = {
    ...s,
    images: s.images.flatMap((im) => (gone.has(im.col) ? [] : [{ ...im, col: to[im.col] ?? im.col - gone.size }])),
    stats: { ...s.stats, columns: next, cells: cells.length, formulas: cells.filter((c) => 'f' in c && c.f).length },
    doc: {
      ...d,
      styles,
      columns: d.columns.filter((_, c) => !gone.has(c)),
      cells,
      config: { ...d.config, merges: moveMerges(d.config.merges, to), freezeColumns: to.slice(0, d.config.freezeColumns).filter((x) => x !== null).length },
    },
  };
  return { sheet, left: gone.size };
}

// ------------------------------------------------------------------ comparing
/** The own (not comment) columns as texts, without the empty rows and columns at the end. A formula counts as "=": its references move with the rows. */
function gridOf(doc: Pick<StoredSheet, 'cells'>, own: number[]) {
  const place = new Map(own.map((c, i) => [c, i]));
  const shown = new Map<string, string>();
  let rows = 0;
  let cols = 0;
  for (const c of doc.cells) {
    const i = place.get(c.c);
    const t = textOf(c.v) || (c.f ? '=' : '');
    if (i === undefined || !t) continue;
    shown.set(at(c.r, i), c.f ? '=' : t);
    rows = Math.max(rows, c.r + 1);
    cols = Math.max(cols, i + 1);
  }
  const grid = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => shown.get(at(r, c)) ?? ''));
  return { grid, rows, cols };
}
type Grid = ReturnType<typeof gridOf>;
const isNumber = (t: string) => t === '=' || /^[-+]?[\d.,\s]*\d[\d.,\s]*%?$/.test(t);

/** The row with the column headings: the first one (of 15) that is mostly filled with words. */
function headingRow(g: Grid): number {
  for (let r = 0; r < Math.min(15, g.rows); r++) if (g.grid[r]!.filter((t) => t && !isNumber(t)).length >= Math.max(1, g.cols * 0.6)) return r;
  return 0;
}

function alignColumns(a: Grid, b: Grid): { pairs: [number, number][]; moved: [number, number][]; gone: number[]; added: number[]; heads: [string[], string[]] } {
  const parts = (g: Grid) => {
    const h = headingRow(g);
    return Array.from({ length: g.cols }, (_, c) => {
      const body = new Map<string, number>();
      let size = 0;
      for (let r = h + 1; r < g.rows; r++) {
        const t = g.grid[r]![c]!;
        if (t) {
          body.set(t, (body.get(t) ?? 0) + 1);
          size++;
        }
      }
      return { head: g.grid[h]?.[c] ?? '', body, size };
    });
  };
  const x = parts(a);
  const y = parts(b);
  const key = (t: string) => t.toLowerCase().replace(/\s+/g, ' ');
  const match = (i: number, j: number) => {
    const p = x[i]!;
    const q = y[j]!;
    if (p.head && key(p.head) === key(q.head)) return true;
    if (!p.size && !q.size) return !p.head && !q.head;
    let both = 0;
    for (const [t, n] of p.body) both += Math.min(n, q.body.get(t) ?? 0);
    return (2 * both) / (p.size + q.size) >= 0.5;
  };
  const heads: [string[], string[]] = [x.map((p) => p.head), y.map((p) => p.head)];
  const inPlace = x.length === y.length && x.every((p, i) => match(i, i) || (!p.size && !y[i]!.size && !y.some((q) => q.head && key(q.head) === key(p.head)) && !x.some((q) => q.head && key(q.head) === key(y[i]!.head))));
  if (inPlace) return { pairs: x.map((_, i) => [i, i]), moved: [], gone: [], added: [], heads };
  const n = x.length;
  const m = y.length;
  const ok = x.map((_, i) => y.map((_, j) => match(i, j)));
  const best = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, ok[i]![j] ? best[i + 1]![j + 1]! + 1 : 0);
  const pairs: [number, number][] = [];
  const gone: number[] = [];
  const added: number[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && ok[i]![j] && best[i]![j] === best[i + 1]![j + 1]! + 1) pairs.push([i++, j++]);
    else if (i < n && (j >= m || best[i + 1]![j]! >= best[i]![j + 1]!)) gone.push(i++);
    else added.push(j++);
  }
  const moved: [number, number][] = [];
  for (const g of [...gone]) {
    const to = added.find((k) => x[g]!.head && key(x[g]!.head) === key(y[k]!.head));
    if (to === undefined) continue;
    moved.push([g, to]);
    gone.splice(gone.indexOf(g), 1);
    added.splice(added.indexOf(to), 1);
  }
  return { pairs, moved, gone, added, heads };
}

/** Rows compared with words: larger blocks are compared cell by cell only. */
const FUZZY_PAIRS = 1_000_000;
const MAX_PAIRS = 25_000_000;
/** Two rows are "the same row, edited" from this likeness on; below it, one was deleted and another one added. */
const ALIKE = 0.5;

function alignRows(a: string[][], b: string[][]): [number, number][] {
  const width = Math.max(a[0]?.length ?? 0, b[0]?.length ?? 0);
  // A running number (1, 2, 3 …) changes for every row below an added one: it says almost nothing about which row it is.
  const isSerial = (g: string[][], c: number) => {
    let numbers = 0;
    let steps = 0;
    let last = NaN;
    for (const row of g) {
      if (!/^\d+$/.test(row[c]!)) continue;
      const v = Number(row[c]);
      if (numbers++ && v === last + 1) steps++;
      last = v;
    }
    return numbers >= 3 && steps >= (numbers - 1) * 0.7;
  };
  const serial = Array.from({ length: width }, (_, c) => isSerial(a, c) && isSerial(b, c));
  const ids = new Map<string, number>([['', 0]]);
  const texts = [''];
  const intern = (t: string) => {
    let i = ids.get(t);
    if (i === undefined) {
      i = texts.length;
      ids.set(t, i);
      texts.push(t);
    }
    return i;
  };
  const A = a.map((r) => Int32Array.from(r, intern));
  const B = b.map((r) => Int32Array.from(r, intern));
  const weight = Float32Array.from(texts, (t) => (!t ? 0 : isNumber(t) ? 0.4 : 1 + Math.min(t.length, 20) / 20));
  const words = texts.map((t) => (!t || isNumber(t) ? null : new Set(t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean))));
  const wordLikeness = (p: number, q: number) => {
    const u = words[p];
    const v = words[q];
    if (!u?.size || !v?.size) return 0;
    let both = 0;
    for (const w of u) if (v.has(w)) both++;
    return (2 * both) / (u.size + v.size);
  };
  const fullKey = (r: Int32Array) => r.join(',');
  const looseKey = (r: Int32Array) => r.map((x, c) => (serial[c] ? 0 : x)).join(',');
  const keysA = [A.map(fullKey), A.map(looseKey)] as const;
  const keysB = [B.map(fullKey), B.map(looseKey)] as const;
  const blank = (r: Int32Array) => r.every((x) => x === 0);
  const likeness = (r: Int32Array, s: Int32Array, fuzzy: boolean) => {
    let sum = 0;
    let of = 0;
    for (let c = 0; c < width; c++) {
      const p = r[c]!;
      const q = s[c]!;
      if (!p && !q) continue;
      const w = serial[c] ? 0.05 : Math.max(weight[p]!, weight[q]!);
      of += w;
      if (p === q) sum += w;
      else if (fuzzy && p && q) sum += w * wordLikeness(p, q);
    }
    return of ? sum / of : 1;
  };
  const score = (i: number, j: number, fuzzy: boolean) => {
    if (keysA[0][i] === keysB[0][j]) return blank(A[i]!) ? 0.3 : 1;
    if (blank(A[i]!) || blank(B[j]!)) return 0;
    const like = likeness(A[i]!, B[j]!, fuzzy);
    return like >= ALIKE ? 0.49 * like * like : 0; // two edited rows never outweigh one that is exactly the same
  };

  const out: [number, number][] = [];
  const solve = (a0: number, a1: number, b0: number, b1: number, level: 0 | 1): void => {
    while (a0 < a1 && b0 < b1 && keysA[0][a0] === keysB[0][b0]) out.push([a0++, b0++]);
    while (a0 < a1 && b0 < b1 && keysA[0][a1 - 1] === keysB[0][b1 - 1]) out.push([--a1, --b1]);
    const n = a1 - a0;
    const m = b1 - b0;
    if (!n || !m) return;
    if (n * m > FUZZY_PAIRS) {
      // Rows that occur exactly once in both, in the same order, split a large block into small ones.
      const once = (keys: string[], from: number, to: number) => {
        const seen = new Map<string, number>();
        for (let i = from; i < to; i++) seen.set(keys[i]!, seen.has(keys[i]!) ? -1 : i);
        return seen;
      };
      const inB = once(keysB[level], b0, b1);
      const anchors = [...once(keysA[level], a0, a1)].flatMap(([k, i]) => (i >= 0 && (inB.get(k) ?? -1) >= 0 ? [[i, inB.get(k)!] as [number, number]] : []));
      const chain = increasing(anchors);
      if (chain.length) {
        let p = a0;
        let q = b0;
        for (const [i, j] of chain) {
          solve(p, i, q, j, level);
          out.push([i, j]);
          p = i + 1;
          q = j + 1;
        }
        return solve(p, a1, q, b1, level);
      }
      if (level === 0) return solve(a0, a1, b0, b1, 1);
      if (n * m > MAX_PAIRS) {
        for (let k = 0; k < Math.min(n, m); k++) if (score(a0 + k, b0 + k, true) > 0) out.push([a0 + k, b0 + k]);
        return;
      }
    }
    const fuzzy = n * m <= FUZZY_PAIRS;
    const step = new Uint8Array(n * m);
    let below = new Float32Array(m + 1);
    for (let i = n - 1; i >= 0; i--) {
      const row = new Float32Array(m + 1);
      for (let j = m - 1; j >= 0; j--) {
        const s = score(a0 + i, b0 + j, fuzzy);
        const pair = s > 0 ? below[j + 1]! + s : -1;
        const skipA = below[j]!;
        const skipB = row[j + 1]!;
        if (pair >= skipA && pair >= skipB) {
          row[j] = pair;
          step[i * m + j] = 1;
        } else if (skipA >= skipB) {
          row[j] = skipA;
          step[i * m + j] = 2;
        } else {
          row[j] = skipB;
          step[i * m + j] = 3;
        }
      }
      below = row;
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
      const s = step[i * m + j];
      if (s === 1) out.push([a0 + i++, b0 + j++]);
      else if (s === 2) i++;
      else j++;
    }
  };
  solve(0, a.length, 0, b.length, 0);
  out.sort((p, q) => p[0] - q[0]);

  // An empty row that was filled in, in its place, is an edited row.
  const filled: [number, number][] = [];
  let [i0, j0] = [0, 0];
  for (const [i, j] of [...out, [a.length, b.length] as [number, number]]) {
    if (i - i0 === j - j0) for (let k = 0; k < i - i0; k++) if (blank(A[i0 + k]!)) filled.push([i0 + k, j0 + k]);
    i0 = i + 1;
    j0 = j + 1;
  }
  return [...out, ...filled].sort((p, q) => p[0] - q[0]);
}

/** The longest chain of pairs in which the second number rises as well (the pairs are in the order of the first). */
function increasing(pairs: [number, number][]): [number, number][] {
  const list = [...pairs].sort((p, q) => p[0] - q[0]);
  const ends: number[] = [];
  const before = new Int32Array(list.length).fill(-1);
  list.forEach((p, i) => {
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[ends[mid]!]![1] < p[1]) lo = mid + 1;
      else hi = mid;
    }
    if (lo) before[i] = ends[lo - 1]!;
    ends[lo] = i;
  });
  const out: [number, number][] = [];
  for (let i = ends[ends.length - 1] ?? -1; i >= 0; i = before[i]!) out.push(list[i]!);
  return out.reverse();
}

const clip = (t: string) => (t.length > 140 ? `${t.slice(0, 139)}…` : t);
const rowText = (r: string[]) => clip(r.filter(Boolean).join(' | ')) || '(empty row)';
const ownOf = (doc: StoredSheet) => doc.columns.flatMap((c, i) => (isComment(c) ? [] : [i]));

/** Compares a stored worksheet with one of the file (whose comment columns were left out with `withoutComments`). */
export function compareSheets(stored: StoredSheet, file: ImportedSheet): SheetComparison {
  const own = ownOf(stored);
  const a = gridOf(stored, own);
  const b = gridOf(file.doc, file.doc.columns.map((_, i) => i));
  const cols = alignColumns(a, b);
  const both = [...cols.pairs, ...cols.moved].sort((p, q) => p[0] - q[0]);
  const pick = (g: Grid, side: 0 | 1) => g.grid.map((r) => both.map((p) => r[p[side]]!));
  const A = pick(a, 0);
  const B = pick(b, 1);
  const rows = both.length ? alignRows(A, B) : [];
  const usedA = new Set(rows.map((p) => p[0]));
  const usedB = new Set(rows.map((p) => p[1]));
  let gone = A.flatMap((_, i) => (usedA.has(i) ? [] : [i]));
  let added = B.flatMap((_, i) => (usedB.has(i) ? [] : [i]));
  // The same row elsewhere: moved (only when there is no doubt which one it is).
  const movedRows: [number, number][] = [];
  for (const i of gone) {
    const key = A[i]!.join('\u0001');
    if (!A[i]!.some(Boolean) || gone.filter((k) => A[k]!.join('\u0001') === key).length > 1) continue;
    const there = added.filter((k) => B[k]!.join('\u0001') === key);
    if (there.length === 1) movedRows.push([i, there[0]!]);
  }
  gone = gone.filter((i) => !movedRows.some((m) => m[0] === i));
  added = added.filter((j) => !movedRows.some((m) => m[1] === j));
  const rowPairs = [...rows, ...movedRows].sort((p, q) => p[0] - q[0]);

  const head = (t: string, i: number) => clip(t) || `(column ${i + 1}, no heading)`;
  const changes: SheetChange[] = [
    ...cols.added.map((j) => ({ change: 'Added' as const, what: 'column' as const, at: j + 1, text: head(cols.heads[1][j]!, j) })),
    ...cols.gone.map((i) => ({ change: 'Deleted' as const, what: 'column' as const, at: i + 1, text: head(cols.heads[0][i]!, i) })),
    ...cols.moved.map(([, j]) => ({ change: 'Moved' as const, what: 'column' as const, at: j + 1, text: head(cols.heads[1][j]!, j) })),
    ...added.map((j) => ({ change: 'Added' as const, what: 'row' as const, at: j + 1, text: rowText(b.grid[j]!) })),
    ...gone.map((i) => ({ change: 'Deleted' as const, what: 'row' as const, at: i + 1, text: rowText(a.grid[i]!) })),
    ...movedRows.map(([, j]) => ({ change: 'Moved' as const, what: 'row' as const, at: j + 1, text: rowText(b.grid[j]!) })),
  ];
  const colPairs = both.map(([i, j]) => [own[i]!, j] as [number, number]);
  const sameRows = !gone.length && !added.length && !movedRows.length;
  const sameColumns = !cols.gone.length && !cols.added.length && !cols.moved.length;
  return { sameRows, sameColumns, cells: sameRows && sameColumns ? replaceDocument(stored, file).cellsChanged : 0, changes, rowPairs, colPairs, keptRows: rowPairs.filter(([i]) => A[i]!.some(Boolean)).length };
}

// ------------------------------------------------------------------ the documents that are saved
const stable = (x: unknown): string => JSON.stringify(x, (_, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([p], [q]) => (p < q ? -1 : 1))) : v)) ?? '';

/**
 * Replace: the cells of the existing worksheet that get another text, formula or look. Rows, columns, their settings (locks, hidden,
 * widths), frozen lines and the comment columns are not touched, so every comment stays where it is.
 */
export function replaceDocument(stored: StoredSheet, file: ImportedSheet) {
  const own = ownOf(stored);
  const to: (number | null)[] = file.doc.columns.map((_, i) => own[i] ?? null);
  const ownSet = new Set(own);
  const old = new Map(stored.cells.filter((c) => ownSet.has(c.c)).map((c) => [at(c.r, c.c), c]));
  const cells: DocCell[] = [];
  const styles: Record<string, Record<string, unknown>> = {};
  let cellsChanged = 0;
  const put = (r: number, c: number, next: { v: DocCell['v']; f: string | null; style: Record<string, unknown> | null }) => {
    const was = old.get(at(r, c));
    const wasStyle = was?.s ? ((stored.styles[was.s] as Record<string, unknown>) ?? null) : null;
    // The same formula with another last result, or the same text written in another way (5 and "5"), is no change.
    const sameContent = formulaOf(was?.f) === formulaOf(next.f) && (!!next.f || textOf(was?.v) === textOf(next.v));
    const sameLook = stable(wasStyle ?? {}) === stable(next.style ?? {});
    if (sameContent && sameLook) return;
    if (!sameContent) cellsChanged++;
    const v = sameContent ? (was?.v ?? null) : next.v;
    const f = sameContent ? (was?.f ?? null) : next.f;
    let s: string | undefined;
    if (next.style && Object.keys(next.style).length) {
      const json = stable(next.style);
      s = keys.get(json);
      if (!s) {
        s = `n${keys.size + 1}`;
        keys.set(json, s);
        styles[s] = next.style;
      }
    }
    cells.push({ r, c, v, ...(f ? { f } : {}), ...(s ? { s } : {}), ...(was?.p ? { p: was.p } : {}) });
  };
  const keys = new Map<string, string>();
  const seen = new Set<string>();
  for (const c of file.doc.cells) {
    const n = to[c.c];
    if (n === null || n === undefined || c.r >= stored.rows.length) continue;
    seen.add(at(c.r, n));
    const f = c.f ? moveFormula(c.f, to, stored.columns.length, stored.rows.length) : null;
    put(c.r, n, { v: c.v, f, style: c.s ? ((file.doc.styles[c.s] as Record<string, unknown>) ?? null) : null });
  }
  for (const [k, c] of old) if (!seen.has(k)) put(c.r, c.c, { v: null, f: null, style: null });

  const ofComments = stored.config.merges.filter((m) => Array.from({ length: m.c2 - m.c1 + 1 }, (_, i) => m.c1 + i).every((c) => !ownSet.has(c)));
  const merges = [...moveMerges(file.doc.config.merges, to).filter((m) => m.r2 < stored.rows.length), ...ofComments];
  const byPlace = (l: SheetConfig['merges']) => stable([...l].map((m) => `${m.r1}|${m.c1}|${m.r2}|${m.c2}`).sort());
  const looksChanged = cells.length > cellsChanged || byPlace(merges) !== byPlace(stored.config.merges);
  return { columns: stored.columns, rows: stored.rows, cells, styles, config: { ...stored.config, merges }, cellsChanged, looksChanged };
}

/**
 * A separate worksheet next to the existing one ("BOQ (2)"). Columns, rows and cells that are in both keep their settings: what is hidden
 * from vendors stays hidden, and what they may fill in stays open.
 */
export function separateDocument<T extends { columns: DocColumn[]; rows: DocRow[]; cells: DocCell[] }>(doc: T, stored: StoredSheet, cmp: SheetComparison): T {
  const oldCol = new Map(cmp.colPairs.map(([i, j]) => [j, i]));
  const oldRow = new Map(cmp.rowPairs.map(([i, j]) => [j, i]));
  const columns = doc.columns.map((c, j) => {
    const o = stored.columns[oldCol.get(j) ?? -1];
    return o ? { ...c, header: o.header, dataType: o.dataType, owner: o.owner, isRequired: o.isRequired, visibleToVendors: o.visibleToVendors, choices: o.choices, defaultValue: o.defaultValue, currency: o.currency, validation: o.validation } : c;
  });
  const rows = doc.rows.map((r, j) => {
    const o = stored.rows[oldRow.get(j) ?? -1];
    return o ? { ...r, vendorEditable: o.vendorEditable, isRequired: o.isRequired, allowVendorDelete: o.allowVendorDelete, isLocked: o.isLocked } : r;
  });
  const settings = new Map(stored.cells.filter((c) => c.p).map((c) => [at(c.r, c.c), c.p!]));
  if (!settings.size) return { ...doc, columns, rows };
  const newCol = new Map(cmp.colPairs);
  const newRow = new Map(cmp.rowPairs);
  const byNew = new Map(
    [...settings].flatMap(([k, p]) => {
      const [r, c] = k.split('|').map(Number) as [number, number];
      const nr = newRow.get(r);
      const nc = newCol.get(c);
      return nr === undefined || nc === undefined ? [] : [[at(nr, nc), p] as const];
    }),
  );
  const cells = doc.cells.map((c) => {
    const p = byNew.get(at(c.r, c.c));
    byNew.delete(at(c.r, c.c));
    return p ? { ...c, p } : c;
  });
  for (const [k, p] of byNew) {
    const [r, c] = k.split('|').map(Number) as [number, number];
    cells.push({ r, c, v: null, p });
  }
  return { ...doc, columns, rows, cells };
}
