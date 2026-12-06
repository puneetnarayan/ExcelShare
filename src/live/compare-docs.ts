import { isClosedText, isPointClosed } from '@shared/compare-status';
import type { CompareValue, Comparison, ComparisonGridCell } from '@shared/schemas/comparison';
import type { DocColumn, DocRow } from '@shared/sheet-document';
import type { LoadedDocument } from './sheet/adapter';

export { isClosedText, isPointClosed };
/** Pastel header colour per vendor (cycles). */
export const VENDOR_TINTS = ['#dbeafe', '#fce7f3', '#dcfce7', '#fef3c7', '#ede9fe', '#cffafe', '#ffe4e6', '#e0e7ff'];
export const FROZEN_BG = '#fffbe0';
export const GREEN_BG = '#dcfce7';
export const RED_BG = '#fdeeee';
/** Master content changed after allotment (kept from the workbook views). */
/** Last cell edited / added after the Admin's last decision (replaces the light red). */
export const EDITED_BG = '#fff59d';
export const CHANGED_BG = '#fff466';
const GRID_LINE = '#94a3b8';
const BLOCK_LINE = '#475569';

const text = (v: CompareValue) => (v === null ? '' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'number' ? v.toLocaleString() : v);

type Style = Record<string, unknown>;
const PX_PER_CHAR = 7.4;
const MIN_W = 84;
const MAX_W = 340;
const LINE_H = 17;

/** Width (px) that shows the longest line of the given texts, within sensible limits. */
const fitWidth = (texts: string[], floor = MIN_W) => {
  let longest = 0;
  for (const t of texts) for (const line of t.split('\n')) longest = Math.max(longest, line.length);
  return Math.max(floor, Math.min(MAX_W, Math.round(longest * PX_PER_CHAR + 22)));
};
/** Lines a text needs in a column of the given width (word wrapping estimated by characters). */
const linesFor = (t: string, width: number) => {
  const per = Math.max(4, Math.floor((width - 14) / PX_PER_CHAR));
  return t.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / per)), 0);
};

/**
 * One read-only worksheet document per compared worksheet, laid out for reviewing: row 1 = frozen headers and each vendor's name
 * (merged over its block, with rows closed), then the master's frozen identifier columns (keeping the master's own formatting)
 * and each vendor's last `count` filled cells. The vendor's last cell is green only when it says "Point closed" (vendor wording such as
 * "Noted" stays light red until the Admin adds "Point closed"); light yellow instead of red when it was edited or added since the
 * Admin's last decision on that file (or since allotment). Content the master changed after allotment stays bright yellow. Columns are auto-fitted, text wraps, all cells have borders.
 */
export function buildCompareDocs(c: Comparison, count: number, showClosed: boolean): LoadedDocument[] {
  const n = Math.max(1, Math.min(5, count));
  return c.grid.map((g) => {
    const F = g.frozenHeaders.length;
    const total = F + c.vendors.length * n;
    const styles: Record<string, Style> = {};
    const cache = new Map<string, string>();
    const border = (left = false): Style => {
      const line = { s: 1, cl: { rgb: GRID_LINE } };
      return { t: line, b: line, r: line, l: left ? { s: 8, cl: { rgb: BLOCK_LINE } } : line };
    };
    const sty = (base: Style | undefined, over: Style): string => {
      const merged: Style = { tb: 3, vt: 1, ...(base ?? {}), ...over };
      const key = JSON.stringify(merged);
      let id = cache.get(key);
      if (!id) {
        id = `s${cache.size}`;
        cache.set(key, id);
        styles[id] = merged;
      }
      return id;
    };
    const baseOf = (key: string | null | undefined) => (key ? g.styles?.[key] : undefined);
    const hasBg = (st: Style | undefined) => !!(st && (st as { bg?: unknown }).bg);

    const rowsOut = g.rows.filter((r) => {
      if (showClosed) return true;
      const withContent = r.vendors.filter((x) => x.length > 0);
      return !(withContent.length > 0 && withContent.every((x) => isClosedText(x[x.length - 1]!.v)));
    });

    // ---- texts per column (for auto-fit) and per cell -------------------------------------------
    const colTexts: string[][] = Array.from({ length: total }, () => []);
    g.frozenHeaders.forEach((h, i) => colTexts[i]!.push(h));
    rowsOut.forEach((r) => {
      r.frozen.forEach((v, i) => colTexts[i]!.push(text(v)));
      r.vendors.forEach((all, vi) => {
        const shown = all.slice(-n);
        shown.forEach((cell, j) => colTexts[F + vi * n + (n - shown.length + j)]!.push(text(cell.v)));
      });
    });
    const widths = colTexts.map((t, i) => fitWidth(t, i < F ? Math.max(MIN_W, Math.min(g.frozenWidths?.[i] ?? MIN_W, 160)) : MIN_W + 10));
    // a vendor block must be wide enough for the vendor's name
    c.vendors.forEach((v, vi) => {
      const need = Math.round(`${v.vendorName} · ${v.rowsClosed}/${v.rowsTotal} closed`.length * 8 + 20);
      const have = widths.slice(F + vi * n, F + vi * n + n).reduce((a, b) => a + b, 0);
      if (have < need) for (let k = 0; k < n; k++) widths[F + vi * n + k] = Math.round(widths[F + vi * n + k]! + (need - have) / n);
    });

    const col = (i: number, header: string): DocColumn => ({ id: `${g.sheetId}:c${i}`, header, dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, width: widths[i]!, choices: [], defaultValue: null, currency: null, validation: null });
    const columns: DocColumn[] = Array.from({ length: total }, (_, i) => col(i, i < F ? g.frozenHeaders[i]! : (c.vendors[Math.floor((i - F) / n)]?.vendorName ?? '')));

    const cells: LoadedDocument['cells'] = [];
    const heights: number[] = [34];
    g.frozenHeaders.forEach((h, i) => cells.push({ r: 0, c: i, v: h, s: sty(undefined, { bg: { rgb: FROZEN_BG }, bl: 1, ht: 2, vt: 2, bd: border(), cl: { rgb: '#1f2937' } }) }));
    c.vendors.forEach((v, vi) => {
      const label = `${v.vendorName} · ${v.rowsClosed}/${v.rowsTotal} closed`;
      for (let k = 0; k < n; k++) cells.push({ r: 0, c: F + vi * n + k, v: k === 0 ? label : null, s: sty(undefined, { bg: { rgb: VENDOR_TINTS[vi % VENDOR_TINTS.length]! }, bl: 1, ht: 2, vt: 2, bd: border(k === 0), cl: { rgb: '#1f2937' } }) });
    });

    rowsOut.forEach((r, ri) => {
      const row = ri + 1;
      let lines = 1;
      r.frozen.forEach((v, i) => {
        const base = baseOf(r.frozenStyles?.[i]);
        const t = text(v);
        lines = Math.max(lines, linesFor(t, widths[i]!));
        const bg = r.frozenChanged?.[i] ? CHANGED_BG : hasBg(base) ? undefined : FROZEN_BG;
        cells.push({ r: row, c: i, v: v === null ? null : t, s: sty(base, { bd: border(), ...(bg ? { bg: { rgb: bg } } : {}) }) });
      });
      // empty slots still get borders
      for (let vi = 0; vi < c.vendors.length; vi++) {
        const all: ComparisonGridCell[] = r.vendors[vi] ?? [];
        const shown = all.slice(-n);
        for (let k = 0; k < n; k++) {
          const cell = shown[k - (n - shown.length)];
          const ci = F + vi * n + k;
          const edge = k === 0;
          if (!cell) {
            cells.push({ r: row, c: ci, v: null, s: sty(undefined, { bd: border(edge) }) });
            continue;
          }
          const t = text(cell.v);
          lines = Math.max(lines, linesFor(t, widths[ci]!));
          const base = baseOf(cell.s);
          const last = k === n - 1;
          let bg: string | undefined;
          if (last) bg = isClosedText(cell.v) ? GREEN_BG : cell.edited || cell.changed ? EDITED_BG : RED_BG;
          else if (cell.changed) bg = CHANGED_BG;
          cells.push({ r: row, c: ci, v: t, s: sty(base, { bd: border(edge), ...(bg ? { bg: { rgb: bg } } : {}), ...(last ? { bl: 1 } : {}) }) });
        }
      }
      heights.push(Math.max(24, lines * LINE_H + 8));
    });

    const rows: DocRow[] = Array.from({ length: rowsOut.length + 1 }, (_, i) => ({ id: `${g.sheetId}:r${i}`, height: heights[i] ?? null, vendorEditable: false, isRequired: false, allowVendorDelete: false, isLocked: true }));
    const merges = n > 1 ? c.vendors.map((_, vi) => ({ r1: 0, r2: 0, c1: F + vi * n, c2: F + vi * n + n - 1 })) : [];
    return { sheetId: g.sheetId, name: g.sheetName, revision: 0, columns, rows, cells, styles, config: { merges, freezeRows: 1, freezeColumns: F }, plainFreeze: true, plainHeaders: true };
  });
}
