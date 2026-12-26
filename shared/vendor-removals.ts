import type { DocColumn, DocRow } from './sheet-document.js';
import type { DocImage } from './sheet-images.js';

/** The parts of a master worksheet document that a removal touches. */
export interface RemovableDocument {
  columns: { id: string }[];
  rows: { id: string }[];
  cells: { r: number; c: number }[];
  config: { merges: { r1: number; r2: number; c1: number; c2: number }[]; freezeRows: number; freezeColumns: number };
  images?: DocImage[];
}

/** Old index -> new index for the kept positions (`null` for a removed one). */
const remap = (count: number, removed: ReadonlySet<number>): (number | null)[] => {
  let next = 0;
  return Array.from({ length: count }, (_, i) => (removed.has(i) ? null : next++));
};

/**
 * The worksheet as ONE vendor's workbook has it after the Admin removed some columns and rows from it: those are left out and every
 * position after them moves up. Nothing is deleted from the master; the other vendors are not affected.
 */
export function removeFromDocument<T extends RemovableDocument>(doc: T, columnIds: ReadonlySet<string>, rowIds: ReadonlySet<string>): T {
  if (columnIds.size === 0 && rowIds.size === 0) return doc;
  const delCols = new Set(doc.columns.flatMap((c, i) => (columnIds.has(c.id) ? [i] : [])));
  const delRows = new Set(doc.rows.flatMap((r, i) => (rowIds.has(r.id) ? [i] : [])));
  if (delCols.size === 0 && delRows.size === 0) return doc;
  const colTo = remap(doc.columns.length, delCols);
  const rowTo = remap(doc.rows.length, delRows);
  /** Index beyond the used range: only shifts by what was removed before it. */
  const beyond = (i: number, _count: number, removed: ReadonlySet<number>) => i - removed.size;
  const cells = doc.cells.flatMap((c) => {
    const nr = rowTo[c.r];
    const nc = colTo[c.c];
    return nr === null || nr === undefined || nc === null || nc === undefined ? [] : [{ ...c, r: nr, c: nc }];
  });
  const merges = doc.config.merges.flatMap((m) => {
    const rs = Array.from({ length: m.r2 - m.r1 + 1 }, (_, k) => rowTo[m.r1 + k]).filter((x): x is number => typeof x === 'number');
    const cs = Array.from({ length: m.c2 - m.c1 + 1 }, (_, k) => colTo[m.c1 + k]).filter((x): x is number => typeof x === 'number');
    if (!rs.length || !cs.length) return [];
    const merged = { r1: rs[0]!, r2: rs[rs.length - 1]!, c1: cs[0]!, c2: cs[cs.length - 1]! };
    return merged.r1 === merged.r2 && merged.c1 === merged.c2 ? [] : [merged];
  });
  const kept = (limit: number, to: (number | null)[]) => to.slice(0, limit).filter((x) => x !== null).length;
  const images = doc.images?.flatMap((im) => {
    const col = im.col < doc.columns.length ? colTo[im.col] : beyond(im.col, doc.columns.length, delCols);
    const row = im.row < doc.rows.length ? rowTo[im.row] : beyond(im.row, doc.rows.length, delRows);
    return col === null || col === undefined || row === null || row === undefined ? [] : [{ ...im, col: Math.max(0, col), row: Math.max(0, row) }];
  });
  return {
    ...doc,
    columns: doc.columns.filter((_, i) => !delCols.has(i)),
    rows: doc.rows.filter((_, i) => !delRows.has(i)),
    cells,
    config: { ...doc.config, merges, freezeRows: kept(doc.config.freezeRows, rowTo), freezeColumns: kept(doc.config.freezeColumns, colTo) },
    ...(images ? { images } : {}),
  };
}

/** A row or column the Admin added to ONE vendor's workbook: `item` follows the row / column `afterId` (null = at the start). */
export interface Addition<T> {
  item: T;
  afterId: string | null;
  /** Its position when it was added; used only when `afterId` no longer exists in the master. */
  position: number;
}
export interface VendorAdditions {
  columns: Addition<DocColumn>[];
  rows: Addition<DocRow>[];
}

/** Replays the additions in the order they were made: each one goes directly behind the row / column it was added after. */
export function insertAdditions<T extends { id: string }>(items: readonly T[], additions: readonly Addition<T>[]): T[] {
  const out = [...items];
  for (const a of additions) {
    if (out.some((x) => x.id === a.item.id)) continue;
    const after = a.afterId === null ? -1 : out.findIndex((x) => x.id === a.afterId);
    out.splice(a.afterId !== null && after < 0 ? Math.min(a.position, out.length) : after + 1, 0, a.item);
  }
  return out;
}

interface GrowableDocument extends Omit<RemovableDocument, 'columns' | 'rows' | 'cells'> {
  columns: DocColumn[];
  rows: DocRow[];
  cells: { r: number; c: number; v: unknown; s?: string | null | undefined }[];
}

/**
 * The worksheet with ONE vendor's added rows and columns in place. New cells are empty and look like the row / column they were added
 * after (not like a frozen heading: then like the one that follows). The frozen area stays as it is in the master.
 */
export function addToDocument<T extends GrowableDocument>(doc: T, add: VendorAdditions): T {
  if (!add.columns.length && !add.rows.length) return doc;
  const columns = insertAdditions(doc.columns, add.columns);
  const rows = insertAdditions(doc.rows, add.rows);
  if (columns.length === doc.columns.length && rows.length === doc.rows.length) return doc;
  const colAt = new Map(columns.map((c, i) => [c.id, i]));
  const rowAt = new Map(rows.map((r, i) => [r.id, i]));
  const colTo = doc.columns.map((c) => colAt.get(c.id)!);
  const rowTo = doc.rows.map((r) => rowAt.get(r.id)!);
  /** For each new position: the old position whose look it takes (its own one for an existing row / column). */
  const looks = (total: number, to: number[], frozen: number) => {
    const from: (number | null)[] = Array.from({ length: total }, () => null);
    to.forEach((n, old) => (from[n] = old));
    return from.map((old, i) => {
      if (old !== null) return { old, own: true };
      let k = i;
      while (k >= 0 && from[k] === null) k--;
      if (k >= 0 && from[k]! >= frozen) return { old: from[k]!, own: false };
      k = i;
      while (k < total && from[k] === null) k++;
      return { old: k < total ? from[k]! : null, own: false };
    });
  };
  const colLook = looks(columns.length, colTo, doc.config.freezeColumns);
  const rowLook = looks(rows.length, rowTo, doc.config.freezeRows);
  const cells = doc.cells.map((c) => ({ ...c, r: rowTo[c.r]!, c: colTo[c.c]! }));
  const styleAt = new Map(doc.cells.filter((c) => c.s).map((c) => [`${c.r}|${c.c}`, c.s]));
  rowLook.forEach((rl, r) =>
    colLook.forEach((cl, c) => {
      if (rl.own && cl.own) return;
      const s = rl.old === null || cl.old === null ? undefined : styleAt.get(`${rl.old}|${cl.old}`);
      if (s) cells.push({ r, c, v: null, s });
    }),
  );
  const shift = (i: number, to: number[], total: number) => (i < to.length ? to[i]! : i + total - to.length);
  const frozenNow = (n: number, to: number[]) => (n > 0 && to.length ? to[Math.min(n, to.length) - 1]! + 1 : n);
  const images = doc.images?.map((im) => ({ ...im, col: shift(im.col, colTo, columns.length), row: shift(im.row, rowTo, rows.length) }));
  return {
    ...doc,
    columns,
    rows,
    cells,
    // A merge that is split by the new row / column grows with it, as in Excel.
    config: { ...doc.config, merges: doc.config.merges.map((m) => ({ ...m, r1: shift(m.r1, rowTo, rows.length), r2: shift(m.r2, rowTo, rows.length), c1: shift(m.c1, colTo, columns.length), c2: shift(m.c2, colTo, columns.length) })), freezeRows: frozenNow(doc.config.freezeRows, rowTo), freezeColumns: frozenNow(doc.config.freezeColumns, colTo) },
    ...(images ? { images } : {}),
  };
}

/** One vendor's copy of a master worksheet: with what was added to it and without what was removed from it. */
export function vendorDocument<T extends GrowableDocument>(doc: T, copy: { additions: VendorAdditions; removedColumns: ReadonlySet<string>; removedRows: ReadonlySet<string> }): T {
  return removeFromDocument(addToDocument(doc, copy.additions), copy.removedColumns, copy.removedRows);
}
