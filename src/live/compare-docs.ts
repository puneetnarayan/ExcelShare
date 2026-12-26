import { isClosedText, isPointClosed } from '../../shared/compare-status.js';
import { splitHeaderDate } from '../../shared/stamp.js';
import type { CompareValue, Comparison, ComparisonGridCell } from '../../shared/schemas/comparison.js';
import type { DocColumn, DocRow } from '../../shared/sheet-document.js';
import type { LoadedDocument } from './sheet/adapter';
import { DEFAULT_SETTINGS, isCenterText } from '../../shared/schemas/settings';

export { isClosedText, isPointClosed };
/** Pastel header colour per vendor (cycles). */
export const VENDOR_TINTS = ['#dbeafe', '#fce7f3', '#dcfce7', '#fef3c7', '#ede9fe', '#cffafe', '#ffe4e6', '#e0e7ff'];
export const FROZEN_BG = '#ffffff';
export const GREEN_BG = '#dcfce7';
export const RED_BG = '#fdeeee';
/** The two Config colours: the vendor comment column and the Admin comment column (set on the Config page; pastel). */
export interface Palette {
  vendor: string;
  admin: string;
  /** The headings of the added columns always keep these colours, even when the cells are shown white. */
  headVendor?: string;
  headAdmin?: string;
}
export const DEFAULT_PALETTE: Palette = { vendor: DEFAULT_SETTINGS.vendorColour, admin: DEFAULT_SETTINGS.adminColour };
/** A slightly deeper shade of a pastel, for the column heading so it stands out from the cells below it. */
export function deeper(hex: string, by = 0.1): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(v * (1 - by)).toString(16).padStart(2, '0');
  return `#${f((n >> 16) & 255)}${f((n >> 8) & 255)}${f(n & 255)}`;
}
/** Master content changed after allotment (kept from the workbook views). */
/** Last cell edited / added after the Admin's last decision (replaces the light red). */
export const EDITED_BG = '#fff59d';
export const CHANGED_BG = '#fff466';
const GRID_LINE = '#94a3b8';
const BLOCK_LINE = '#1e293b';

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

/** Where an Admin review cell is saved: that vendor's workbook, this worksheet, this row and column. */
export interface ReviewTarget {
  vendorWorkbookId: string;
  masterSheetId: string;
  rowId: string;
  columnId: string;
  ver: number;
  /** The column's name, for the message after saving (the vendor's own cells have no title in this view). */
  header?: string;
  vendorName?: string;
  /** Which cell it is: an Admin column, a vendor comment column, or one of the vendor's own answers. */
  kind?: 'admin' | 'vendor' | 'answer';
}
export interface CompareBuild {
  docs: LoadedDocument[];
  /** Key `${sheetId}|${r}|${c}` (sheet-local row / column index in the document). */
  targets: Map<string, ReviewTarget>;
}
/** An Admin comment cell: white until something is written in it, then the Config colour; "Point closed" is the usual light green. */
export const reviewFill = (v: CompareValue, admin: string = DEFAULT_PALETTE.admin) => (isClosedText(v) ? GREEN_BG : v === null || v === undefined || v === '' ? '#ffffff' : admin);

/**
 * One worksheet document per compared worksheet, laid out for reviewing: header row(s) = frozen headers and each vendor's name
 * (merged over its block, with rows closed), then the master's frozen identifier columns (keeping the master's own formatting)
 * and each vendor's last `count` filled cells, followed - when the Admin added one - by the Admin review cell of that vendor
 * (a comment or "Point closed"). Every cell of a vendor can be edited, filled in or cleared; the items on the left only in the master. Without a review column, the vendor's last cell is green when it says
 * "Point closed", light yellow when edited since the Admin's last decision, otherwise light red. Content the master changed after
 * allotment stays bright yellow. Columns are auto-fitted, text wraps, all cells have borders.
 */
export function buildCompareDocs(c: Comparison, count: number, showClosed: boolean, palette: Palette = DEFAULT_PALETTE): CompareBuild {
  const n = Math.max(1, Math.min(8, count));
  const targets = new Map<string, ReviewTarget>();
  const docs = c.grid.map((g) => {
    const F = g.frozenHeaders.length;
    const rv = g.review ? 1 : 0;
    const added = g.added ?? [];
    const A = added.length;
    const V = c.vendors.length;
    // Every vendor gets exactly `n` columns: its newest added Admin / vendor columns (the ones that apply to it, at most `n`) on the right and, in the
    // slots that are left, the last filled cells of its row. No empty padding columns and no columns that belong to another vendor.
    const addedOf = c.vendors.map((v) => added.map((col, k) => (!col.forVendors || col.forVendors.includes(v.vendorId) ? k : -1)).filter((k) => k >= 0).slice(-n));
    const O = addedOf.map((a) => n - a.length); // ordinary slots per vendor
    const B = n; // columns per vendor block
    const H = A > 0 ? 2 : 1; // header rows: vendor name, column title with its "dt: date" on a second line
    const total = F + V * B;
    const styles: Record<string, Style> = {};
    const cache = new Map<string, string>();
    const border = (left = false): Style => {
      const line = { s: 1, cl: { rgb: GRID_LINE } };
      return { t: line, b: line, r: line, l: left ? { s: 8, cl: { rgb: BLOCK_LINE } } : line };
    };
    const sty = (base: Style | undefined, over: Style): string => {
      const merged: Style = { tb: 3, vt: 1, ...(base ?? {}), ff: 'Calibri', fs: 9, ...over };
      const key = JSON.stringify(merged);
      let id = cache.get(key);
      if (!id) {
        id = `s${cache.size}`;
        cache.set(key, id);
        styles[id] = merged;
      }
      return id;
    };
    const hasBg = (st: Style | undefined) => !!(st && (st as { bg?: unknown }).bg);
    const baseOf = (key: string | null | undefined) => (key ? g.styles?.[key] : undefined);
    const closedFor = (r: Comparison['grid'][number]['rows'][number], vi: number) => (g.review ? isPointClosed(r.reviews?.[vi]?.v ?? null) : isClosedText(r.vendors[vi]![r.vendors[vi]!.length - 1]?.v));
    const hasContent = (r: Comparison['grid'][number]['rows'][number], vi: number) => r.vendors[vi]!.length > 0 || (g.review ? (r.reviews?.[vi]?.v ?? null) !== null : false) || (r.comments?.[vi] ?? null) !== null;

    const rowsOut = g.rows.filter((r) => {
      if (showClosed) return true;
      const withContent = c.vendors.map((_, vi) => vi).filter((vi) => hasContent(r, vi));
      return !(withContent.length > 0 && withContent.every((vi) => closedFor(r, vi)));
    });

    // ---- texts per column (for auto-fit) ---------------------------------------------------------
    const colTexts: string[][] = Array.from({ length: total }, () => []);
    g.frozenHeaders.forEach((h, i) => colTexts[i]!.push(h));
    rowsOut.forEach((r) => {
      r.frozen.forEach((v, i) => colTexts[i]!.push(text(v)));
      r.vendors.forEach((all, vi) => {
        const o = O[vi]!;
        const shown = o > 0 ? all.slice(-o) : [];
        shown.forEach((cell, j) => colTexts[F + vi * B + (o - shown.length + j)]!.push(text(cell.v)));
        addedOf[vi]!.forEach((k, j) => colTexts[F + vi * B + o + j]!.push(text(r.added?.[k]?.[vi]?.v ?? null)));
      });
    });
    const widths = colTexts.map((t, i) => {
      const inBlock = i >= F ? (i - F) % B : -1;
      if (inBlock >= 0 && inBlock >= O[Math.floor((i - F) / B)]!) return Math.max(190, fitWidth(t, 190));
      return fitWidth(t, i < F ? Math.max(MIN_W, Math.min(g.frozenWidths?.[i] ?? MIN_W, 160)) : MIN_W + 10);
    });
    c.vendors.forEach((v, vi) => {
      const need = Math.round(`${v.vendorName} · ${v.rowsClosed}/${v.rowsTotal} closed`.length * 8 + 20);
      const have = widths.slice(F + vi * B, F + vi * B + B).reduce((a, b) => a + b, 0);
      if (have < need) for (let k = 0; k < B; k++) widths[F + vi * B + k] = Math.round(widths[F + vi * B + k]! + (need - have) / B);
    });

    const col = (i: number, header: string): DocColumn => ({ id: `${g.sheetId}:c${i}`, header, dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, width: widths[i]!, choices: [], defaultValue: null, currency: null, validation: null });
    const columns: DocColumn[] = Array.from({ length: total }, (_, i) => col(i, i < F ? g.frozenHeaders[i]! : (c.vendors[Math.floor((i - F) / B)]?.vendorName ?? '')));

    const cells: LoadedDocument['cells'] = [];
    const heights: number[] = A > 0 ? [34, 34] : [34];
    const headStyle = (bg: string, left = false) => sty(undefined, { bg: { rgb: bg }, bl: 1, ht: 2, vt: 2, bd: border(left), cl: { rgb: '#1f2937' } });
    g.frozenHeaders.forEach((h, i) => {
      cells.push({ r: 0, c: i, v: h, s: headStyle(FROZEN_BG) });
      if (A > 0) for (let hr = 1; hr < H; hr++) cells.push({ r: hr, c: i, v: null, s: headStyle(FROZEN_BG) });
    });
    c.vendors.forEach((v, vi) => {
      const label = `${v.vendorName} · ${v.rowsClosed}/${v.rowsTotal} closed`;
      const tint = VENDOR_TINTS[vi % VENDOR_TINTS.length]!;
      for (let k = 0; k < B; k++) cells.push({ r: 0, c: F + vi * B + k, v: k === 0 ? label : null, s: headStyle(tint, k === 0) });
      if (A > 0) {
        for (let k = 0; k < O[vi]!; k++) cells.push({ r: 1, c: F + vi * B + k, v: null, s: headStyle('#ffffff', k === 0) }); // the vendor's own answers: no extra title
        addedOf[vi]!.forEach((ak, j) => {
          const col = added[ak]!;
          // The date is that vendor's own: when it submitted (vendor column) or when the Admin approved / asked for changes (Admin column).
          const dt = splitHeaderDate(col.header.replace(/\{\{\s*date\s*\}\}/gi, col.dates[vi] ?? '').replace(/\s+$/, ''));
          cells.push({ r: 1, c: F + vi * B + O[vi]! + j, v: dt.dateLine ? `${dt.title}\n${dt.dateLine}` : dt.title, s: headStyle(col.kind === 'admin' ? palette.admin : palette.vendor) });
        });
      }
    });

    rowsOut.forEach((r, ri) => {
      const row = ri + H;
      let lines = 1;
      r.frozen.forEach((v, i) => {
        const base = baseOf(r.frozenStyles?.[i]);
        const t = text(v);
        lines = Math.max(lines, linesFor(t, widths[i]!));
        const bg = r.frozenChanged?.[i] ? CHANGED_BG : hasBg(base) ? undefined : FROZEN_BG;
        cells.push({ r: row, c: i, v: v === null ? null : t, s: sty(base, { bd: border(), ...(bg ? { bg: { rgb: bg }, cl: { rgb: '#000000' } } : {}) }) });
      });
      for (let vi = 0; vi < V; vi++) {
        const all: ComparisonGridCell[] = r.vendors[vi] ?? [];
        const o = O[vi]!;
        const shown = o > 0 ? all.slice(-o) : [];
        // The slots without content stand for the row's empty columns, so the Admin can fill those in here as well.
        const blanks = o - shown.length;
        const fill = blanks > 0 ? (r.empty?.[vi] ?? []).slice(-blanks) : [];
        for (let k = 0; k < o; k++) {
          const cell = shown[k - (o - shown.length)];
          const ci = F + vi * B + k;
          const edge = k === 0;
          if (!cell) {
            cells.push({ r: row, c: ci, v: null, s: sty(undefined, { bd: border(edge) }) });
            const slot = fill[k - (blanks - fill.length)];
            const at = slot && g.fillable?.[slot[0]];
            if (slot && at && r.rowId) targets.set(`${g.sheetId}|${row}|${ci}`, { vendorWorkbookId: c.vendors[vi]!.vendorWorkbookId, masterSheetId: g.sheetId, rowId: r.rowId, columnId: at.columnId, ver: slot[1], kind: 'answer', header: at.header, vendorName: c.vendors[vi]!.vendorName });
            continue;
          }
          const t = text(cell.v);
          lines = Math.max(lines, linesFor(t, widths[ci]!));
          const base = baseOf(cell.s);
          const last = k === o - 1;
          let bg: string | undefined;
          if (last && !rv) bg = isClosedText(cell.v) ? GREEN_BG : cell.edited || cell.changed ? EDITED_BG : RED_BG;
          else if (cell.changed) bg = CHANGED_BG;
          else if (rv && cell.edited) bg = EDITED_BG; // stays coloured after the Admin has added a review
          cells.push({ r: row, c: ci, v: t, s: sty(base, { bd: border(edge), ...(bg ? { bg: { rgb: bg }, cl: { rgb: '#000000' } } : {}), ...(last && !rv ? { bl: 1 } : {}) }) });
          // The Admin may correct every cell of a vendor here, locked for the vendor or not: it is saved into that vendor's workbook.
          if (cell.columnId && cell.editable && r.rowId) targets.set(`${g.sheetId}|${row}|${ci}`, { vendorWorkbookId: c.vendors[vi]!.vendorWorkbookId, masterSheetId: g.sheetId, rowId: r.rowId, columnId: cell.columnId, ver: cell.ver ?? 0, kind: 'answer', header: cell.header, vendorName: c.vendors[vi]!.vendorName });
        }
        addedOf[vi]!.forEach((ak, j) => {
          const col = added[ak]!;
          const ci = F + vi * B + o + j;
          const cell = r.added?.[ak]?.[vi] ?? null;
          if (!cell) {
            cells.push({ r: row, c: ci, v: null, s: sty(undefined, { bd: border(j === 0 && o === 0), bg: { rgb: '#ffffff' } }) });
            return;
          }
          const t = text(cell.v);
          lines = Math.max(lines, linesFor(t, widths[ci]!));
          const fill = col.kind === 'admin' ? reviewFill(cell.v, palette.admin) : isClosedText(cell.v) ? GREEN_BG : t === '' ? '#ffffff' : palette.vendor;
          cells.push({ r: row, c: ci, v: t === '' ? null : t, s: sty(undefined, { bd: border(), bg: { rgb: fill }, cl: { rgb: '#000000' }, bl: 1 }) });
          // The Admin can write in every added column (Admin or vendor comments): it is saved into that vendor's workbook.
          if (r.rowId) targets.set(`${g.sheetId}|${row}|${ci}`, { vendorWorkbookId: c.vendors[vi]!.vendorWorkbookId, masterSheetId: g.sheetId, rowId: r.rowId, columnId: col.columnId, ver: cell.ver, kind: col.kind });
        });
      }
      heights.push(Math.max(24, lines * LINE_H + 8));
    });

    // The line between vendors is drawn from both sides: the left edge of a vendor's first column and the right edge of the column
    // before it (a thin neighbouring border can otherwise win over it).
    const blockLine = { s: 8, cl: { rgb: BLOCK_LINE } };
    for (const cell of cells) {
      if (cell.c < F - 1 || (cell.c + 1 - F) % B !== 0 || !cell.s) continue;
      const st = styles[cell.s];
      if (st) cell.s = sty(st, { bd: { ...(st.bd ?? {}), r: blockLine } });
    }

    const rows: DocRow[] = Array.from({ length: rowsOut.length + H }, (_, i) => ({ id: `${g.sheetId}:r${i}`, height: heights[i] ?? null, vendorEditable: false, isRequired: false, allowVendorDelete: false, isLocked: true }));
    const merges: { r1: number; r2: number; c1: number; c2: number }[] = [];
    if (B > 1) c.vendors.forEach((_, vi) => merges.push({ r1: 0, r2: 0, c1: F + vi * B, c2: F + vi * B + B - 1 }));
    if (A > 0) {
      for (let i = 0; i < F; i++) merges.push({ r1: 0, r2: H - 1, c1: i, c2: i });
    }
    return { sheetId: g.sheetId, name: g.sheetName, revision: 0, columns, rows, cells, styles, config: { merges, freezeRows: H, freezeColumns: F }, plainFreeze: true, plainHeaders: true } as LoadedDocument;
  });
  return { docs, targets };
}

/**
 * A vendor workbook with an Admin review column: every cell of that column gets the comparison's look
 * (green when it says "Point closed", light red otherwise, grid border), empty cells included.
 */
export function paintReviewColumns(doc: LoadedDocument, palette: Palette = DEFAULT_PALETTE, centerWords: readonly string[] = []): LoadedDocument {
  const idx = doc.columns.map((c, i) => (c.adminReview ? i : -1)).filter((i) => i >= 0);
  const commentIdx = doc.columns.map((c, i) => (c.vendorComment ? i : -1)).filter((i) => i >= 0);
  if (!idx.length && !commentIdx.length) return doc;
  const styles: Record<string, Style> = { ...(doc.styles as Record<string, Style>) };
  const line = { s: 1, cl: { rgb: GRID_LINE } };
  // Header = the Config colour; the cells stay white until something is written in them, then they take the same colour
  // ("Point closed" is the usual light green). The grid lines follow the table of the master: each cell takes the borders of the
  // same row in the last ordinary column with a heading, so the new column looks like part of the table.
  const refCol = (() => {
    for (let i = doc.columns.length - 1; i >= 0; i--) if (!doc.columns[i]!.adminReview && !doc.columns[i]!.vendorComment && doc.columns[i]!.header.trim() !== '' && !(idx.includes(i) || commentIdx.includes(i))) return i;
    return -1;
  })();
  const bordersAt = (r: number): Style => {
    const ref = refCol >= 0 ? doc.cells.find((x) => x.r === r && x.c === refCol) : undefined;
    const st = (ref?.s ? (doc.styles as Record<string, Style>)[ref.s] : undefined) ?? {};
    const pick = (k: 't' | 'b' | 'l' | 'r') => (st[k] as Style | undefined) ?? line;
    return { t: pick('t'), b: pick('b'), l: pick('l'), r: pick('r') };
  };
  const cellBase = { tb: 3, vt: 1, ff: 'Calibri', fs: 9, cl: { rgb: '#000000' } };
  const keyed = new Map<string, string>();
  const styleFor = (r: number, fill: string, centre = false): string => {
    // "Point closed" is centred as well as green (as in the sheet).
    const merged = { ...cellBase, ...bordersAt(r), bg: { rgb: fill }, ...(centre ? { ht: 2, vt: 2 } : {}) };
    const sig = JSON.stringify(merged);
    let k = keyed.get(sig);
    if (!k) {
      k = `__col_${keyed.size}`;
      keyed.set(sig, k);
      styles[k] = merged;
    }
    return k;
  };
  const filled = (v: unknown) => v !== null && v !== undefined && v !== '';
  const fillOf = (v: unknown, colour: string) => (isClosedText(v as CompareValue) ? GREEN_BG : filled(v) ? colour : '#ffffff');
  const cells = doc.cells.filter((c) => !idx.includes(c.c) && !commentIdx.includes(c.c));
  for (const c of commentIdx) {
    for (let r = 0; r < doc.rows.length; r++) {
      const old = doc.cells.find((x) => x.r === r && x.c === c);
      cells.push({ ...(old ?? { r, c, v: null }), s: styleFor(r, fillOf(old?.v, palette.vendor), isClosedText(old?.v as CompareValue) || isCenterText(old?.v, centerWords)) });
    }
  }
  for (const c of idx) {
    for (let r = 0; r < doc.rows.length; r++) {
      const old = doc.cells.find((x) => x.r === r && x.c === c);
      cells.push({ ...(old ?? { r, c, v: null }), s: styleFor(r, fillOf(old?.v, palette.admin), isClosedText(old?.v as CompareValue) || isCenterText(old?.v, centerWords)) });
    }
  }
  // The name of an added column is written in the first rows of the sheet (title, then "dt: date" below it), not in the column bar.
  const headStyle = '__comment_head';
  const vendorHeadStyle = '__vendor_comment_head';
  const headBase = { tb: 3, vt: 2, ht: 2, bl: 1, ff: 'Calibri', fs: 9, cl: { rgb: '#000000' }, t: line, b: line, r: line, l: line };
  styles[headStyle] = { ...headBase, bg: { rgb: palette.headAdmin ?? palette.admin } };
  styles[vendorHeadStyle] = { ...headBase, bg: { rgb: palette.headVendor ?? palette.vendor } };
  const out = cells.filter(() => true);
  for (const c of [...idx, ...commentIdx]) {
    const { title, dateLine } = splitHeaderDate(doc.columns[c]!.header);
    if (!doc.rows.length) continue;
    const at = out.findIndex((x) => x.r === 0 && x.c === c);
    const old = at >= 0 ? out[at]! : undefined;
    const hasText = !!old && old.v !== null && old.v !== undefined && old.v !== '';
    // A heading whose date was typed over by hand ("ABB commentdt: 12-11-2026 11:32", its line break lost) is put back as title + "dt: date" on
    // its own line and keeps the heading look (fill, bold, centred). Any other content in that cell stays as it is.
    const typed = hasText && typeof old!.v === 'string' ? /^([^\r\n]{1,80}?)\s*(?:\r\n|\r|\n)?\s*dt\s*:[ \t]*([^\r\n]*)$/i.exec(old!.v.trim()) : null;
    if (hasText && !typed) continue; // real content stays
    const text = typed ? `${typed[1]!.trim()}\ndt: ${typed[2]!.trim()}`.trimEnd() : dateLine ? `${title}\n${dateLine}` : title;
    const next = { ...(old ?? { r: 0, c }), v: text, s: commentIdx.includes(c) ? vendorHeadStyle : headStyle };
    if (at >= 0) out[at] = next as (typeof out)[number];
    else out.push(next as (typeof out)[number]);
  }
  return { ...doc, cells: out, styles: styles as LoadedDocument['styles'] };
}
