import { sheetImageUrl, type DocImage } from '../../../shared/sheet-images.js';
import type { CellScalar } from '../../../shared/cell-values.js';
import type {
  CellSettings,
  DocCell,
  DocColumn,
  DocRow,
  SaveSheetDocumentInput,
  SheetConfig,
} from '../../../shared/sheet-document.js';
import { isoToSerial, serialToIso } from './dates.js';
import { OK_BG, isOkWord } from '../../../shared/ok-words.js';
import { isCenterText } from '../../../shared/schemas/settings.js';
import {
  effectiveCellAccess,
  effectiveValidation,
  type CellAccess,
  type ValidationRule,
} from '../../../shared/sheet-document.js';


/*
 * Pure conversion between the stored "sheet document" and Univer's worksheet snapshot.
 * No Univer runtime is imported here, so every rule below is unit-tested in plain Node.
 *
 * Identity travels INSIDE the grid: each row/column keeps its database UUID in
 * `rowData[i].custom.id` / `columnData[i].custom.id` (Univer moves that metadata together with
 * the row/column on insert, delete and move). Cell permission settings live in
 * `cellData[r][c].custom.p`.
 */

// Univer cell value types (CellValueType).
const T_STRING = 1;
const T_NUMBER = 2;
const T_BOOLEAN = 3;
const DATE_FORMAT = 'yyyy-mm-dd';
const DATE_STYLE: Record<string, unknown> = { n: { pattern: DATE_FORMAT } };

type Style = Record<string, unknown>;
export interface UCell {
  v?: unknown;
  t?: number;
  f?: string | null;
  si?: string | null;
  s?: string | Style | null;
  p?: { body?: { dataStream?: string } } | null;
  custom?: { p?: CellSettings } | null;
}
export interface UMeta {
  id?: string;
  [key: string]: unknown;
}
export interface USheet {
  id: string;
  name: string;
  rowCount: number;
  columnCount: number;
  cellData?: Record<number, Record<number, UCell | null | undefined> | undefined>;
  rowData?: Record<number, { h?: number; ah?: number; custom?: UMeta } | undefined>;
  columnData?: Record<number, { w?: number; custom?: UMeta } | undefined>;
  mergeData?: { startRow: number; endRow: number; startColumn: number; endColumn: number }[];
  freeze?: { xSplit?: number; ySplit?: number; startRow?: number; startColumn?: number };
  [key: string]: unknown;
}

export const SHEET_FONT = 'Calibri';
export const SHEET_FONT_SIZE = 9;

/**
 * Display rules applied to every worksheet when it is opened (before the baseline is taken, so they are not edits):
 * Calibri 9 in EVERY cell (frozen part included, whatever the uploaded file said; the frozen part gets no colour of its own); "Point closed" (any case) light green
 * and centred; text on a light coloured cell is black. Existing workbooks follow the same rule because it is applied on load, not stored.
 */
export function normaliseDocument(doc: LoadedDocument, centerWords: readonly string[] = []): LoadedDocument {
  const styles: Record<string, Style> = {};
  for (const [k, st] of Object.entries(doc.styles)) styles[k] = blackOnFill({ ...st, ff: SHEET_FONT, fs: SHEET_FONT_SIZE });
  const headerRows = Math.max(0, doc.config.freezeRows || 0); // the frozen rows are the header
  const cells = doc.cells.map((c) => {
    let s = c.s;
    if (isOkWord(c.v)) {
      const key = `${s ?? ''}__ok`;
      styles[key] ??= { ...(s ? styles[s] : {}), ff: SHEET_FONT, fs: SHEET_FONT_SIZE, bg: { rgb: OK_BG }, cl: { rgb: '#000000' }, ht: 2, vt: 2 };
      s = key;
    } else if (isCenterText(c.v, centerWords)) {
      // A text listed in Config ("Noted", "Agreed", ...) is centred in its cell, whatever else the cell looks like.
      const key = `${s ?? ''}__ctr`;
      styles[key] ??= { ...(s ? styles[s] : {}), ff: SHEET_FONT, fs: SHEET_FONT_SIZE, ht: 2, vt: 2 };
      s = key;
    }
    // Only the header rows (the frozen rows) are bold; the text below them never is.
    if (s && c.r >= headerRows && styles[s]?.bl) {
      const key = `${s}__nb`;
      styles[key] ??= { ...styles[s], bl: 0 };
      s = key;
    }
    return s === c.s ? c : { ...c, s };
  });
  // Row heights always follow the content, so a stored height is dropped before the baseline is taken (it is never an edit).
  const rows = doc.rows.map((r) => (r.height === null ? r : { ...r, height: null }));
  return { ...doc, styles, cells, rows };
}

export const DEFAULT_COLUMN_WIDTH = 88;
export const MIN_ROWS = 100;
export const MIN_COLUMNS = 26;

// ================================================================ load: document -> Univer
export interface LoadedDocument {
  sheetId: string;
  name: string;
  /** An extra worksheet added for this vendor only (listed as such in the Index). */
  extra?: boolean;
  revision: number;
  columns: DocColumn[];
  rows: DocRow[];
  cells: DocCell[];
  styles: Record<string, Style>;
  config: SheetConfig;
  /** Cells changed in the master after allotment / first publication (bright yellow). */
  changed?: { r: number; c: number }[];
  /** Admin view of a vendor file: cells the vendor changed since the Admin's last decision (tinted in the vendor's colour). */
  edited?: { r: number; c: number }[];
  /** Colour (hex) of the cells a vendor changes. */
  changeColour?: string;
  /** The document colours its frozen cells itself; the engine then draws only the bold boundary lines. */
  plainFreeze?: boolean;
  /** Neutral row/column headers (no lock colours or icons), for read-only review sheets. */
  plainHeaders?: boolean;
  /** Pictures placed in the worksheet (shown, never editable). */
  images?: DocImage[];
}

const colMeta = (c: DocColumn): UMeta => ({
  id: c.id,
  header: c.header,
  dataType: c.dataType,
  owner: c.owner,
  isRequired: c.isRequired,
  visibleToVendors: c.visibleToVendors,
  choices: c.choices,
  defaultValue: c.defaultValue,
  currency: c.currency,
  validation: c.validation,
  ...(c.adminReview ? { adminReview: true } : {}),
  ...(c.vendorComment ? { vendorComment: true } : {}),
});
const rowMeta = (r: DocRow): UMeta => ({
  id: r.id,
  vendorEditable: r.vendorEditable,
  isRequired: r.isRequired,
  allowVendorDelete: r.allowVendorDelete,
  isLocked: r.isLocked,
});

/** Text inside a (light) coloured cell is always black, whatever colour it was saved with. Dark fills keep their own text colour. */
export function blackOnFill(style: Style): Style {
  const bg = (style as { bg?: { rgb?: string } }).bg?.rgb;
  const m = typeof bg === 'string' ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(bg) : null;
  if (!m) return style;
  const [r, g, b] = [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
  const light = (Math.max(r, g, b) + Math.min(r, g, b)) / 510 >= 0.5;
  return light ? ({ ...style, cl: { rgb: '#000000' } } as Style) : style;
}

export function docToUniver(
  doc: LoadedDocument,
  opts: { padded: boolean; stylePrefix: string; tableLook?: boolean },
): { sheet: USheet; styles: Record<string, Style> } {
  const styles: Record<string, Style> = {};
  const styleId = (key: string) => `${opts.stylePrefix}${key}`;
  for (const [key, style] of Object.entries(doc.styles)) styles[styleId(key)] = style;

  const columnData: NonNullable<USheet['columnData']> = {};
  doc.columns.forEach((c, i) => {
    columnData[i] = { w: c.width, custom: colMeta(c) };
  });
  const rowData: NonNullable<USheet['rowData']> = {};
  doc.rows.forEach((r, i) => {
    // No stored height: row heights always fit the content (the controller fits them after load and on every change).
    rowData[i] = { custom: rowMeta(r) };
  });

  const dateStyleId = styleId('__date');
  const cellData: NonNullable<USheet['cellData']> = {};
  for (const c of doc.cells) {
    const col = doc.columns[c.c];
    const cell: UCell = {};
    let style: string | undefined = c.s ? styleId(c.s) : undefined;
    let v: CellScalar = c.v;
    if (col?.dataType === 'DATE' && typeof v === 'string') {
      const serial = isoToSerial(v);
      if (serial !== null) {
        v = serial;
        if (!style) {
          styles[dateStyleId] = DATE_STYLE;
          style = dateStyleId;
        }
      }
    }
    if (typeof v === 'number') {
      cell.v = v;
      cell.t = T_NUMBER;
    } else if (typeof v === 'boolean') {
      cell.v = v ? 1 : 0;
      cell.t = T_BOOLEAN;
    } else if (typeof v === 'string') {
      cell.v = v;
      cell.t = T_STRING;
    }
    if (c.f) cell.f = c.f;
    if (style) cell.s = style;
    if (c.p) cell.custom = { p: c.p };
    (cellData[c.r] ??= {})[c.c] = cell;
  }

  // The Admin / vendor comment columns look like the table next to them: each cell takes the border (and, where it has no
  // fill of its own, the fill and text format) of the cell on its left in the same row. Applies to old files as well.
  const flagged = (c: DocColumn | undefined) => !!c && (c.adminReview || c.vendorComment);
  const BLACK_LINE = { s: 1, cl: { rgb: '#000000' } };
  // (Not in the master editor: its styles are saved back to the master, so they are only drawn, never stored.)
  doc.columns.forEach((c, fc) => {
    if (!opts.tableLook || !flagged(c)) return;
    let nc = fc - 1;
    while (nc >= 0 && (flagged(doc.columns[nc]) || !doc.columns[nc]?.id)) nc--;
    for (let r = 0; r < doc.rows.length; r++) {
      const own = cellData[r]?.[fc];
      const near = nc >= 0 ? cellData[r]?.[nc] : undefined;
      const ownStyle: Style = typeof own?.s === 'string' ? { ...(styles[own.s] ?? {}) } : {};
      const nearStyle: Style = typeof near?.s === 'string' ? { ...(styles[near.s] ?? {}) } : {};
      const merged: Style = { ...nearStyle, ...ownStyle, bd: ownStyle.bd ?? nearStyle.bd ?? { t: BLACK_LINE, b: BLACK_LINE, l: BLACK_LINE, r: BLACK_LINE } };
      if (!ownStyle.bg && nearStyle.bg) merged.bg = nearStyle.bg;
      const key = styleId(`__table_${JSON.stringify(merged)}`);
      styles[key] = merged;
      (cellData[r] ??= {})[fc] = { ...(own ?? {}), s: key };
    }
  });

  const rowCount = opts.padded ? Math.max(doc.rows.length + 50, MIN_ROWS) : Math.max(doc.rows.length, 1);
  const columnCount = opts.padded ? Math.max(doc.columns.length + 6, MIN_COLUMNS) : Math.max(doc.columns.length, 1);
  const sheet: USheet = {
    id: doc.sheetId,
    name: doc.name,
    rowCount,
    columnCount,
    defaultColumnWidth: DEFAULT_COLUMN_WIDTH,
    defaultStyle: { tb: 3, ff: SHEET_FONT, fs: SHEET_FONT_SIZE }, // word wrap on by default (3 = WrapStrategy.WRAP); Calibri 9
    cellData,
    rowData,
    columnData,
    mergeData: doc.config.merges.map((m) => ({ startRow: m.r1, endRow: m.r2, startColumn: m.c1, endColumn: m.c2 })),
  };
  if (doc.config.freezeRows || doc.config.freezeColumns) {
    sheet.freeze = {
      xSplit: doc.config.freezeColumns,
      ySplit: doc.config.freezeRows,
      startColumn: doc.config.freezeColumns,
      startRow: doc.config.freezeRows,
    };
  }
  return { sheet, styles };
}

// ================================================================ save: Univer -> document
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Plain text of a rich-text cell (formatting runs are flattened). */
export function richText(p: UCell['p']): string | null {
  const stream = p?.body?.dataStream;
  if (typeof stream !== 'string') return null;
  return stream.replace(/\r\n$/, '').replace(/\r\n|\r/g, '\n').replace(/\n$/, '');
}

function scalarOf(cell: UCell, column: DocColumn | undefined): CellScalar {
  let v: unknown = cell.v;
  if (v === undefined || v === null) {
    const text = richText(cell.p);
    if (text !== null && text !== '') v = text;
  }
  if (v === undefined || v === null || v === '') return null;
  if (cell.t === T_BOOLEAN) return v === 1 || v === true || v === '1' || String(v).toLowerCase() === 'true';
  if (column?.dataType === 'DATE' && typeof v === 'number') return serialToIso(v) ?? v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v;
  return String(v);
}

const isBlankStyle = (s: Style | null | undefined) => !s || Object.keys(s).length === 0;
export const canon = (v: unknown): string => JSON.stringify(v, (_k, val) => (isObj(val) && !Array.isArray(val) ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : 1))) : val));
const stripUndefined = <T>(o: T): T => JSON.parse(JSON.stringify(o)) as T;

export interface LayoutNeeds {
  /** Row indexes (within the used extent) that have no id yet. The engine stamps ids and calls again. */
  rowsNeedingId: number[];
  colsNeedingId: number[];
  lastRow: number;
  lastCol: number;
}

const rowHasContent = (sheet: USheet, r: number) => {
  const row = sheet.cellData?.[r];
  return !!row && Object.values(row).some((c) => !!c && (c.v !== undefined || !!c.f || !!c.s || !!c.custom?.p));
};

/** Used extent: everything up to the last row/column that has an id, content, formatting or a merge. */
export function layoutNeeds(sheet: USheet, idsOnly = false): LayoutNeeds {
  let lastRow = -1;
  let lastCol = -1;
  for (const [k, v] of Object.entries(sheet.rowData ?? {})) if (v?.custom?.id) lastRow = Math.max(lastRow, Number(k));
  for (const [k, v] of Object.entries(sheet.columnData ?? {})) if (v?.custom?.id) lastCol = Math.max(lastCol, Number(k));
  // A vendor workbook never gets new rows or columns: formatting or text outside the table (in the empty area around it) is not part of it.
  if (idsOnly) {
    const rowsNeedingId: number[] = [];
    const colsNeedingId: number[] = [];
    for (let r = 0; r <= lastRow; r++) if (!sheet.rowData?.[r]?.custom?.id) rowsNeedingId.push(r);
    for (let c = 0; c <= lastCol; c++) if (!sheet.columnData?.[c]?.custom?.id) colsNeedingId.push(c);
    return { rowsNeedingId, colsNeedingId, lastRow, lastCol };
  }
  for (const [rk, row] of Object.entries(sheet.cellData ?? {})) {
    if (!row || !rowHasContent(sheet, Number(rk))) continue;
    lastRow = Math.max(lastRow, Number(rk));
    for (const [ck, cell] of Object.entries(row)) if (cell && (cell.v !== undefined || cell.f || cell.s || cell.custom?.p)) lastCol = Math.max(lastCol, Number(ck));
  }
  for (const m of sheet.mergeData ?? []) {
    lastRow = Math.max(lastRow, m.endRow);
    lastCol = Math.max(lastCol, m.endColumn);
  }
  const rowsNeedingId: number[] = [];
  const colsNeedingId: number[] = [];
  for (let r = 0; r <= lastRow; r++) if (!sheet.rowData?.[r]?.custom?.id) rowsNeedingId.push(r);
  for (let c = 0; c <= lastCol; c++) if (!sheet.columnData?.[c]?.custom?.id) colsNeedingId.push(c);
  return { rowsNeedingId, colsNeedingId, lastRow, lastCol };
}

const COL_DEFAULTS = { header: '', dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, choices: [], defaultValue: null, currency: null, validation: null } as const;
const ROW_DEFAULTS = { vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false } as const;

export interface Snapshot {
  columns: DocColumn[];
  rows: DocRow[];
  /** Canonical content of every non-empty cell, keyed by `${rowId}|${columnId}`. */
  cellKeys: Map<string, string>;
  config: SheetConfig;
  /** Canonical string of the layout (ids, order, widths, flags, merges, freeze) for cheap change detection. */
  layoutKey: string;
}

/** Reads the current grid. Requires every row/column in the used extent to carry an id (see layoutNeeds). */
/**
 * View-only column widths / row heights (a vendor's own resizing, the compact toggle) must never reach the saved
 * layout: the fix maps what is on screen back to what is stored, by column / row id.
 */
export interface SizeFix {
  col(id: string, width: number): number;
  row(id: string, height: number | null): number | null;
}

export function readSheet(sheet: USheet, workbookStyles: Record<string, Style>, fix?: SizeFix, idsOnly = false): { snapshot: Snapshot; cells: (DocCell & { key: string; styleJson: string | null })[]; styleOf: (json: string) => Style } {
  const need = layoutNeeds(sheet, idsOnly);
  if (need.rowsNeedingId.length || need.colsNeedingId.length) throw new Error('Rows or columns without ids: stamp them first');
  const columns: DocColumn[] = [];
  for (let c = 0; c <= need.lastCol; c++) {
    const d = sheet.columnData?.[c];
    const m = (d?.custom ?? {}) as Record<string, unknown>;
    columns.push({
      ...(COL_DEFAULTS as unknown as Omit<DocColumn, 'id' | 'width'>),
      ...(stripUndefined(m) as Partial<DocColumn>),
      id: String(m.id),
      width: Math.min(2000, Math.max(24, Math.round(d?.w ?? DEFAULT_COLUMN_WIDTH))),
    });
    if (fix) columns[c]!.width = fix.col(columns[c]!.id, columns[c]!.width);
  }
  const rows: DocRow[] = [];
  for (let r = 0; r <= need.lastRow; r++) {
    const d = sheet.rowData?.[r];
    const m = (d?.custom ?? {}) as Record<string, unknown>;
    const h = d?.h;
    rows.push({
      ...(ROW_DEFAULTS as unknown as Omit<DocRow, 'id' | 'height'>),
      ...(stripUndefined(m) as Partial<DocRow>),
      id: String(m.id),
      height: typeof h === 'number' && h >= 10 && h <= 1000 && h !== 24 ? Math.round(h) : null,
    });
    if (fix) rows[r]!.height = fix.row(rows[r]!.id, rows[r]!.height);
  }

  const resolveStyle = (s: UCell['s']): Style | null => {
    if (!s) return null;
    const style = typeof s === 'string' ? workbookStyles[s] : s;
    return isBlankStyle(style) ? null : (stripUndefined(style) as Style);
  };

  const cells: (DocCell & { key: string; styleJson: string | null })[] = [];
  const cellKeys = new Map<string, string>();
  for (const [rk, row] of Object.entries(sheet.cellData ?? {})) {
    const r = Number(rk);
    if (!row || r > need.lastRow) continue;
    for (const [ck, cell] of Object.entries(row)) {
      const c = Number(ck);
      if (!cell || c > need.lastCol) continue;
      const v = scalarOf(cell, columns[c]);
      const f = cell.f ? cell.f : null;
      const style = resolveStyle(cell.s);
      const p = cell.custom?.p && Object.keys(cell.custom.p).length ? cell.custom.p : null;
      if (v === null && !f && !style && !p) continue;
      const key = `${rows[r]!.id}|${columns[c]!.id}`;
      const styleJson = style ? canon(style) : null;
      cellKeys.set(key, canon([v, f, styleJson, p]));
      cells.push({ r, c, v, ...(f ? { f } : {}), ...(p ? { p } : {}), key, styleJson });
    }
  }
  const config: SheetConfig = {
    merges: (sheet.mergeData ?? []).map((m) => ({ r1: m.startRow, r2: m.endRow, c1: m.startColumn, c2: m.endColumn })),
    freezeRows: Math.max(0, sheet.freeze?.ySplit ?? 0),
    freezeColumns: Math.max(0, sheet.freeze?.xSplit ?? 0),
  };
  const layoutKey = canon([columns, rows, config]);
  return { snapshot: { columns, rows, cellKeys, config, layoutKey }, cells, styleOf: (json) => JSON.parse(json) as Style };
}

/** Baseline used to decide what changed: built from what the server last confirmed. */
export function baselineFromDocument(doc: LoadedDocument): Snapshot {
  const cellKeys = new Map<string, string>();
  for (const c of doc.cells) {
    const row = doc.rows[c.r];
    const col = doc.columns[c.c];
    if (!row || !col) continue;
    // Mirrors docToUniver: ISO dates in a DATE column are shown with a date format.
    const isDate = col.dataType === 'DATE' && typeof c.v === 'string' && isoToSerial(c.v) !== null;
    const style = c.s ? doc.styles[c.s] : isDate ? DATE_STYLE : null;
    const f = c.f ? c.f : null;
    const p = c.p && Object.keys(c.p).length ? c.p : null;
    if (c.v === null && !f && isBlankStyle(style) && !p) continue;
    cellKeys.set(`${row.id}|${col.id}`, canon([c.v, f, isBlankStyle(style) ? null : canon(stripUndefined(style)), p]));
  }
  const config = doc.config;
  return { columns: doc.columns, rows: doc.rows, cellKeys, config, layoutKey: canon([doc.columns, doc.rows, config]) };
}

export interface SavePlan {
  hasChanges: boolean;
  input: SaveSheetDocumentInput;
  snapshot: Snapshot;
}

/** Diffs the current grid against the baseline. Only changed cells are posted. */
export function planSave(sheet: USheet, workbookStyles: Record<string, Style>, baseline: Snapshot, baseRevision: number, fix?: SizeFix): SavePlan {
  const { snapshot, cells } = readSheet(sheet, workbookStyles, fix);
  const styleKeyByJson = new Map<string, string>();
  const styles: Record<string, Style> = {};
  const out: DocCell[] = [];
  const present = new Set<string>();

  for (const c of cells) {
    present.add(c.key);
    if (baseline.cellKeys.get(c.key) === snapshot.cellKeys.get(c.key)) continue;
    let s: string | null = null;
    if (c.styleJson) {
      s = styleKeyByJson.get(c.styleJson) ?? null;
      if (!s) {
        s = `s${styleKeyByJson.size + 1}`;
        styleKeyByJson.set(c.styleJson, s);
        styles[s] = JSON.parse(c.styleJson) as Style;
      }
    }
    out.push({ r: c.r, c: c.c, v: c.v, ...(c.f ? { f: c.f } : {}), ...(s ? { s } : {}), ...(c.p ? { p: c.p } : {}) });
  }
  // Cells that existed before and are now empty are posted as cleared.
  if (baseline.cellKeys.size) {
    const rowIndex = new Map(snapshot.rows.map((r, i) => [r.id, i]));
    const colIndex = new Map(snapshot.columns.map((c, i) => [c.id, i]));
    for (const key of baseline.cellKeys.keys()) {
      if (present.has(key)) continue;
      const [rowId, colId] = key.split('|') as [string, string];
      const r = rowIndex.get(rowId);
      const c = colIndex.get(colId);
      if (r !== undefined && c !== undefined) out.push({ r, c, v: null });
    }
  }
  const layoutChanged = baseline.layoutKey !== snapshot.layoutKey;
  return {
    hasChanges: layoutChanged || out.length > 0,
    snapshot,
    input: { baseRevision, columns: snapshot.columns, rows: snapshot.rows, cells: out, styles, config: snapshot.config },
  };
}

/** After a confirmed save the new baseline is simply what we just read. */
export const baselineAfterSave = (plan: SavePlan): Snapshot => plan.snapshot;

// ================================================================ permissions & validation on the live grid
const colOf = (sheet: USheet, c: number): DocColumn => {
  const m = (sheet.columnData?.[c]?.custom ?? {}) as Partial<DocColumn>;
  return { ...(COL_DEFAULTS as unknown as Omit<DocColumn, 'id' | 'width'>), ...m, id: String(m.id ?? ''), width: sheet.columnData?.[c]?.w ?? DEFAULT_COLUMN_WIDTH } as DocColumn;
};
const rowOf = (sheet: USheet, r: number): DocRow => {
  const m = (sheet.rowData?.[r]?.custom ?? {}) as Partial<DocRow>;
  return { ...(ROW_DEFAULTS as unknown as Omit<DocRow, 'id' | 'height'>), ...m, id: String(m.id ?? ''), height: null } as DocRow;
};

export const columnAt = colOf;
export const rowAt = rowOf;
export const cellSettingsAt = (sheet: USheet, r: number, c: number): CellSettings | null => sheet.cellData?.[r]?.[c]?.custom?.p ?? null;

/** What a vendor may do in one cell of the live grid. Cells outside the structure are never editable. */
export function accessAt(sheet: USheet, r: number, c: number): CellAccess {
  if (!sheet.rowData?.[r]?.custom?.id || !sheet.columnData?.[c]?.custom?.id) return { visible: false, editable: false, required: false };
  return effectiveCellAccess(colOf(sheet, c), rowOf(sheet, r), cellSettingsAt(sheet, r, c));
}

/** The validation rule that applies to one cell of the live grid (cell rule, else column rule, else dropdown choices). */
export const ruleAt = (sheet: USheet, r: number, c: number): ValidationRule | null => effectiveValidation(colOf(sheet, c), cellSettingsAt(sheet, r, c));

export interface ListRuleSegment {
  options: string[];
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}

/**
 * Dropdown rules to draw in the editor: column-wide rules for the whole used height, minus the cells
 * that carry their own rule (those get their own segment). Contiguous cells are merged into one range.
 */
export function listRuleSegments(sheet: USheet, lastRow: number, lastColumn: number): ListRuleSegment[] {
  const out: ListRuleSegment[] = [];
  for (let c = 0; c <= lastColumn; c++) {
    let start = -1;
    let current: string[] | null = null;
    const close = (end: number) => {
      if (start >= 0 && current) out.push({ options: current, startRow: start, endRow: end, startColumn: c, endColumn: c });
      start = -1;
      current = null;
    };
    for (let r = 0; r <= lastRow; r++) {
      const rule = ruleAt(sheet, r, c);
      const options = rule?.type === 'list' ? rule.options : null;
      const same = options && current && canon(options) === canon(current);
      if (!same) close(r - 1);
      if (options && !same) {
        start = r;
        current = options;
      }
    }
    close(lastRow);
  }
  return out;
}

// ================================================================ restoring unsynced local changes
const isEmptyCell = (c: DocCell) => c.v === null && !c.f && !c.s && !(c.p && Object.keys(c.p).length);

/**
 * Admin: lays a locally stored diff (what saveSheetDocument would have received) over the server's document.
 * Cells are matched by row/column ID, never by position, so structural edits in the diff are handled correctly.
 * Only call this when the diff's baseRevision equals the document's revision.
 */
export function applyAdminDraft(doc: LoadedDocument, draft: SaveSheetDocumentInput): LoadedDocument {
  const byKey = new Map<string, DocCell>();
  const styles: Record<string, Style> = { ...doc.styles };
  for (const c of doc.cells) {
    const row = doc.rows[c.r];
    const col = doc.columns[c.c];
    if (row && col) byKey.set(`${row.id}|${col.id}`, c);
  }
  for (const c of draft.cells) {
    const row = draft.rows[c.r];
    const col = draft.columns[c.c];
    if (!row || !col) continue;
    const key = `${row.id}|${col.id}`;
    if (isEmptyCell(c)) byKey.delete(key);
    else {
      let s: string | undefined;
      if (c.s && draft.styles[c.s]) {
        s = `draft_${c.s}`;
        styles[s] = draft.styles[c.s] as Style;
      }
      byKey.set(key, { r: 0, c: 0, v: c.v, ...(c.f ? { f: c.f } : {}), ...(s ? { s } : {}), ...(c.p ? { p: c.p } : {}) });
    }
  }
  const rowIndex = new Map(draft.rows.map((r, i) => [r.id, i]));
  const colIndex = new Map(draft.columns.map((c, i) => [c.id, i]));
  const cells: DocCell[] = [];
  for (const [key, c] of byKey) {
    const [rowId, colId] = key.split('|') as [string, string];
    const r = rowIndex.get(rowId);
    const cc = colIndex.get(colId);
    if (r !== undefined && cc !== undefined) cells.push({ ...c, r, c: cc });
  }
  return { ...doc, columns: draft.columns, rows: draft.rows, cells, styles, config: draft.config };
}

export interface VendorDraftEdit {
  rowId: string;
  columnId: string;
  value: DocCell['v'];
  formula: string | null;
  expectedVersion: number;
}
/**
 * Vendor: re-applies stored answers. An answer is skipped (and reported) when the cell is no longer editable here, no
 * longer exists, or the server's version of it moved on since the answer was typed - newer server data always wins.
 */
export function applyVendorDraft(doc: LoadedDocument, edits: VendorDraftEdit[], versions: Map<string, number>): { doc: LoadedDocument; applied: VendorDraftEdit[]; skipped: VendorDraftEdit[] } {
  const rowIndex = new Map(doc.rows.map((r, i) => [r.id, i]));
  const colIndex = new Map(doc.columns.map((c, i) => [c.id, i]));
  const cells = new Map<string, DocCell>(doc.cells.map((c) => [`${c.r}|${c.c}`, c]));
  const applied: VendorDraftEdit[] = [];
  const skipped: VendorDraftEdit[] = [];
  for (const e of edits) {
    const r = rowIndex.get(e.rowId);
    const c = colIndex.get(e.columnId);
    const prev = cells.get(`${r}|${c}`);
    // Never restore an answer into a cell that the Admin has locked or hidden in the meantime.
    const editable = r !== undefined && c !== undefined && effectiveCellAccess(doc.columns[c]!, doc.rows[r]!, prev?.p ?? null).editable;
    if (r === undefined || c === undefined || !editable || (versions.get(`${e.rowId}|${e.columnId}`) ?? 0) !== e.expectedVersion) {
      skipped.push(e);
      continue;
    }
    cells.set(`${r}|${c}`, { ...(prev ?? {}), r, c, v: e.value, ...(e.formula ? { f: e.formula } : { f: undefined }) } as DocCell);
    applied.push(e);
  }
  return { doc: { ...doc, cells: [...cells.values()] }, applied, skipped };
}

/** True when the server already holds exactly what `local` holds (used to recognise a save whose reply was lost). */
export function snapshotsEqual(a: Snapshot, b: Snapshot): boolean {
  if (a.layoutKey !== b.layoutKey || a.cellKeys.size !== b.cellKeys.size) return false;
  for (const [k, v] of a.cellKeys) if (b.cellKeys.get(k) !== v) return false;
  return true;
}

/** What a cell SAYS (value + formula), ignoring how it looks: only this makes a cell count as "changed" for the tint. */
export function contentOf(cellKey: string | undefined): string {
  if (cellKey === undefined) return canon([null, null]);
  try {
    const [v, f] = JSON.parse(cellKey) as [unknown, unknown];
    return canon([v ?? null, f ?? null]);
  } catch {
    return cellKey;
  }
}


// ================================================================ pictures
/** Size of the row-number strip and the column-letter strip: the drawing layer measures from the top-left corner of the whole canvas. */
const ROW_HEADER_WIDTH = 46;
const COLUMN_HEADER_HEIGHT = 20;
const FIRST_PASS_ROW_HEIGHT = 24;
export const DRAWING_RESOURCE_NAME = 'SHEET_DRAWING_PLUGIN';

/** The cell (and the distance into it) that lies `pos` pixels from the start of the sheet. */
function anchorAt(pos: number, size: (i: number) => number): { index: number; offset: number } {
  let index = 0;
  let left = Math.max(0, pos);
  for (let guard = 0; guard < 100_000; guard++) {
    const w = size(index);
    if (left < w) break;
    left -= w;
    index++;
  }
  return { index, offset: Math.round(left) };
}

/**
 * The workbook resource that tells the drawing layer which pictures each worksheet shows. Building it into the opening snapshot (instead
 * of inserting the pictures afterwards) keeps them out of the undo history, so nobody can undo a picture away. The picture is loaded from its
 * URL by the browser; its bytes are not part of the sheet. Row heights are only a first estimate: rows are fitted after the sheet opens, and
 * the drawing layer then moves each picture with its cell.
 */
export function drawingsResource(unitId: string, sheets: { sheetId: string; images: DocImage[]; sheet: USheet }[]): { name: string; data: string } | null {
  const out: Record<string, { data: Record<string, unknown>; order: string[] }> = {};
  for (const { sheetId, images, sheet } of sheets) {
    if (!images.length) continue;
    const colW = (i: number) => sheet.columnData?.[i]?.w ?? DEFAULT_COLUMN_WIDTH;
    const rowH = (i: number) => sheet.rowData?.[i]?.h ?? FIRST_PASS_ROW_HEIGHT;
    const data: Record<string, unknown> = {};
    const order: string[] = [];
    for (const img of images) {
      let left = 0;
      for (let c = 0; c < img.col; c++) left += colW(c);
      let top = 0;
      for (let r = 0; r < img.row; r++) top += rowH(r);
      left += img.colOffset;
      top += img.rowOffset;
      const end = { col: anchorAt(left + img.width, colW), row: anchorAt(top + img.height, rowH) };
      data[img.id] = {
        drawingId: img.id,
        drawingType: 0,
        imageSourceType: 'URL',
        source: sheetImageUrl(img.imageId),
        unitId,
        subUnitId: sheetId,
        column: img.col,
        columnOffset: img.colOffset,
        row: img.row,
        rowOffset: img.rowOffset,
        width: img.width,
        height: img.height,
        axisAlignSheetTransform: {
          from: { row: img.row, rowOffset: img.rowOffset, column: img.col, columnOffset: img.colOffset },
          to: { row: end.row.index, rowOffset: end.row.offset, column: end.col.index, columnOffset: end.col.offset },
        },
        transform: { left: ROW_HEADER_WIDTH + left, top: COLUMN_HEADER_HEIGHT + top, width: img.width, height: img.height, flipY: false, flipX: false, angle: 0, skewX: 0, skewY: 0 },
      };
      order.push(img.id);
    }
    out[sheetId] = { data, order };
  }
  return Object.keys(out).length ? { name: DRAWING_RESOURCE_NAME, data: JSON.stringify(out) } : null;
}
