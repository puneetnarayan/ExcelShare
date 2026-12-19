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
