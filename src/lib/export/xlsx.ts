import type ExcelJSType from 'exceljs';
import type { ExcelProtection } from '../../../shared/schemas/excel-password.js';
import type { CellScalar } from '../../../shared/cell-values.js';
import type { Comparison, ComparisonLine, ComparisonVendor } from '../../../shared/schemas/comparison.js';
import { effectiveCellAccess, type CellSettings, type DocColumn, type ValidationRule } from '../../../shared/sheet-document.js';
import { excelSheetNames } from './names.js';
import { addWorksheetPictures } from './pictures.js';
import type { ExportOptions, ExportSheet, WorkbookExport } from './types.js';
import { comparisonPending, diffLabel, lineItem, STATUS_TEXT, type ComparisonExportOptions } from './comparison-model.js';

/*
 * Excel export (browser side, ExcelJS - the same library the importer uses).
 * Carried over: sheet names, values, formulas (with their last value), number formats, fonts, fills, borders,
 * alignment / wrapping, merged cells, column widths, row heights, frozen panes, and list / number validation.
 * Pictures placed in a worksheet are carried (shrunk copies, converted to PNG / JPEG). Not carried (the editor does not store them): charts,
 * conditional formats, named ranges.
 */

const argb = (c: unknown): string | undefined => {
  const raw = typeof c === 'string' ? c : (c as { rgb?: string } | undefined)?.rgb;
  if (!raw) return undefined;
  let m = /^#?([0-9a-f]{6})$/i.exec(raw.trim());
  if (m) return `FF${m[1]!.toUpperCase()}`;
  m = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(raw.trim());
  if (m) return `FF${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`.toUpperCase();
  const r = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(raw);
  if (r) return `FF${[r[1], r[2], r[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  return undefined;
};

const BORDER = ['', 'thin', 'hair', 'dotted', 'dashed', 'dashDot', 'dashDotDot', 'double', 'medium', 'mediumDashed', 'mediumDashDot', 'mediumDashDotDot', 'slantDashDot', 'thick'] as const;
const H = ['', 'left', 'center', 'right', 'justify'] as const;
const V = ['', 'top', 'middle', 'bottom'] as const;

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Univer style object -> ExcelJS style parts. */
export function toExcelStyle(s: Record<string, any> | undefined): Partial<ExcelJSType.Style> {
  if (!s) return { font: { name: 'Calibri', size: 9 } };
  const out: Record<string, any> = {};
  const font: Record<string, any> = { name: 'Calibri', size: 9 }; // every cell: Calibri 9
  if (s.bl) font.bold = true;
  if (s.it) font.italic = true;
  if (s.ul?.s) font.underline = true;
  if (s.st?.s) font.strike = true;
  const fc = argb(s.cl);
  if (fc) font.color = { argb: fc };
  if (Object.keys(font).length) out.font = font;
  const bg = argb(s.bg);
  if (bg) out.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
  const al: Record<string, any> = {};
  if (H[s.ht]) al.horizontal = H[s.ht];
  if (V[s.vt]) al.vertical = V[s.vt];
  if (s.tb === 3) al.wrapText = true;
  if (Object.keys(al).length) out.alignment = al;
  if (s.bd) {
    const border: Record<string, any> = {};
    for (const [k, side] of [['t', 'top'], ['b', 'bottom'], ['l', 'left'], ['r', 'right']] as const) {
      const e = s.bd[k];
      if (e && BORDER[e.s]) border[side] = { style: BORDER[e.s], color: { argb: argb(e.cl) ?? 'FF000000' } };
    }
    if (Object.keys(border).length) out.border = border;
  }
  if (s.n?.pattern && s.n.pattern !== 'General') out.numFmt = s.n.pattern;
  return out as Partial<ExcelJSType.Style>;
}

const pxToWidth = (px: number) => Math.max(2, (px - 5) / 7);
const pxToPoints = (px: number) => Math.round(px * 0.75 * 100) / 100;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validationFor(rule: ValidationRule | null | undefined, col: DocColumn): ExcelJSType.DataValidation | null {
  const r: ValidationRule | null = rule ?? (col.validation ?? (col.dataType === 'SELECT' && col.choices.length ? { type: 'list', options: col.choices } : null));
  if (!r) return null;
  if (r.type === 'list') {
    const joined = r.options.join(',');
    if (!r.options.length || joined.length > 250 || r.options.some((o) => o.includes(',') || o.includes('"'))) return null; // Excel's inline list limits
    return { type: 'list', allowBlank: true, formulae: [`"${joined}"`], showErrorMessage: true, errorTitle: 'Not allowed', error: 'Pick one of the listed options' };
  }
  if (r.type === 'number') {
    const whole = r.integer === true;
    const min = r.min;
    const max = r.max;
    const type = whole ? 'whole' : 'decimal';
    if (min !== undefined && max !== undefined) return { type, operator: 'between', allowBlank: true, formulae: [min, max], showErrorMessage: true };
    if (min !== undefined) return { type, operator: 'greaterThanOrEqual', allowBlank: true, formulae: [min], showErrorMessage: true };
    if (max !== undefined) return { type, operator: 'lessThanOrEqual', allowBlank: true, formulae: [max], showErrorMessage: true };
    return whole ? { type, operator: 'between', allowBlank: true, formulae: [-2147483648, 2147483647], showErrorMessage: true } : null;
  }
  return null; // text length / date rules have no faithful inline equivalent here
}

function writeSheet(ws: ExcelJSType.Worksheet, sh: ExportSheet): void {
  const nCols = Math.max(sh.columns.length, ...sh.cells.map((c) => c.c + 1), 0);
  const nRows = Math.max(sh.rows.length, ...sh.cells.map((c) => c.r + 1), 0);
  for (let c = 0; c < nCols; c++) ws.getColumn(c + 1).width = pxToWidth(sh.columns[c]?.width ?? 88);
  for (let r = 0; r < nRows; r++) {
    const h = sh.rows[r]?.height;
    if (h) ws.getRow(r + 1).height = pxToPoints(h);
  }
  const byPos = new Map(sh.cells.map((c) => [`${c.r}|${c.c}`, c]));
  for (const cell of sh.cells) {
    const x = ws.getCell(cell.r + 1, cell.c + 1);
    const style = cell.s ? sh.styles[cell.s] : undefined;
    const col = sh.columns[cell.c];
    const mapped = toExcelStyle(style);
    let value: any = cell.v;
    if (typeof value === 'string' && col?.dataType === 'DATE' && ISO_DATE.test(value)) {
      value = new Date(`${value}T00:00:00.000Z`);
      if (!mapped.numFmt) mapped.numFmt = 'yyyy-mm-dd';
    }
    if (cell.f && cell.f.startsWith('=') && cell.f.length > 1) x.value = { formula: cell.f.slice(1), ...(value !== null && value !== undefined ? { result: value } : {}) } as ExcelJSType.CellFormulaValue;
    else if (value !== null && value !== undefined && value !== '') x.value = value;
    if (mapped.font) x.font = mapped.font;
    if (mapped.fill) x.fill = mapped.fill;
    if (mapped.alignment) x.alignment = mapped.alignment;
    if (mapped.border) x.border = mapped.border;
    if (mapped.numFmt) x.numFmt = mapped.numFmt;
  }
  // list / number validation: per cell rule first, else the column rule, for every row of the column
  for (let c = 0; c < nCols; c++) {
    const col = sh.columns[c];
    if (!col) continue;
    for (let r = 0; r < nRows; r++) {
      const p = byPos.get(`${r}|${c}`)?.p as CellSettings | null | undefined;
      const dv = validationFor(p?.validation, col);
      if (dv) ws.getCell(r + 1, c + 1).dataValidation = dv;
    }
  }
  for (const m of sh.config.merges) {
    try {
      ws.mergeCells(m.r1 + 1, m.c1 + 1, m.r2 + 1, m.c2 + 1);
    } catch {
      /* overlapping merge in legacy data: keep going */
    }
  }
  if (sh.config.freezeRows || sh.config.freezeColumns) {
    ws.views = [{ state: 'frozen', xSplit: sh.config.freezeColumns, ySplit: sh.config.freezeRows }];
  }
}

const HEAD_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } } as const;
const HEAD_FONT = { bold: true, color: { argb: 'FFFFFFFF' } } as const;

function writeInfoSheet(ws: ExcelJSType.Worksheet, data: WorkbookExport, names: string[]): void {
  ws.getColumn(1).width = 26;
  ws.getColumn(2).width = 34;
  [3, 4, 5, 6, 7, 8].forEach((i) => (ws.getColumn(i).width = 18));
  ws.getCell('A1').value = data.info.title;
  ws.getCell('A1').font = { bold: true, size: 14 };
  let r = 3;
  for (const [k, v] of data.info.facts) {
    ws.getCell(r, 1).value = k;
    ws.getCell(r, 1).font = { bold: true };
    ws.getCell(r, 2).value = v;
    r++;
  }
  r += 1;
  ws.getCell(r, 1).value = 'Columns';
  ws.getCell(r, 1).font = { bold: true, size: 12 };
  r++;
  const head = ['Worksheet', 'Column', 'Name', 'Type', 'Filled by', 'Mandatory', 'Visible to vendors', 'Options'];
  head.forEach((h, i) => {
    const c = ws.getCell(r, i + 1);
    c.value = h;
    c.font = HEAD_FONT;
    c.fill = HEAD_FILL;
  });
  r++;
  data.sheets.forEach((sh, si) => {
    sh.columns.forEach((col, ci) => {
      const row = [names[si]!, columnLetters(ci + 1), col.header || '(no name)', col.dataType, col.owner === 'VENDOR' ? 'Vendor' : 'Master', col.isRequired ? 'Yes' : 'No', col.visibleToVendors ? 'Yes' : 'No', col.choices.join(', ')];
      row.forEach((v, i) => (ws.getCell(r, i + 1).value = v));
      r++;
    });
  });
}

export const columnLetters = (n: number): string => {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};

export async function buildWorkbookXlsx(data: WorkbookExport, options: ExportOptions): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BHQ Vendor Management';
  wb.created = new Date();
  const info = options.infoSheet ? ['Export info'] : [];
  // The Index worksheet comes first and keeps its name even when a worksheet of the workbook is also called "Index" (that one is numbered).
  const allNames = excelSheetNames([...(options.index ? [INDEX_SHEET] : []), ...data.sheets.map((s) => s.name), ...info, ...(options.embedIds ? [BHQ_SHEET] : [])]);
  const indexName = options.index ? allNames[0]! : null;
  const names = options.index ? allNames.slice(1) : allNames;
  if (indexName) writeIndexSheet(wb.addWorksheet(indexName), data.sheets, names, options.protect?.hash, options.protect?.password);
  const pictureIds = new Map<string, number>();
  for (const [i, sh] of data.sheets.entries()) {
    const ws = wb.addWorksheet(names[i]!);
    writeSheet(ws, sh);
    if (sh.images?.length) await addWorksheetPictures(wb, ws, sh.images, pictureIds);
    polishSheet(ws, !!(options.protect || options.embedIds)); // the widths of the view are kept; a vendor workbook file is widened to fit its text
    if (options.protect) await protectSheet(ws, sh, options.protect.canEdit, options.protect.hash, options.protect.password);
    if (indexName) addBackLink(ws, indexName, !!options.protect);
  }
  if (options.infoSheet) {
    const ws = wb.addWorksheet(names[data.sheets.length]!);
    writeInfoSheet(ws, data, names);
    polishSheet(ws, true);
  }
  if (options.embedIds) writeIdSheet(wb.addWorksheet(names[names.length - 1]!), options.embedIds.vendorWorkbookId, data.sheets, names, indexName);
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}


// ---- the Index worksheet: first sheet of every master and vendor workbook file, with a link to every worksheet -------------
/** Name of the first worksheet of a workbook file. */
export const INDEX_SHEET = 'Index';
const LINK_COLOUR = 'FF0563C1';
/** A link to cell A1 of a worksheet of this same file. */
const sheetLink = (name: string): string => `#'${name.replace(/'/g, "''")}'!A1`;

/** What kind of worksheet it is: one of the master's, or an extra one that was added for this vendor only. */
const sheetKind = (sh: ExportSheet): string => (sh.extra ? 'Extra sheet (added for this vendor)' : 'Master sheet');

function writeIndexSheet(ws: ExcelJSType.Worksheet, sheets: ExportSheet[], names: string[], hash?: ExcelProtection, password?: string): void {
  ws.addRow(['No.', 'Worksheet', 'Type']).eachCell((cell) => {
    cell.font = HEAD_FONT;
    cell.fill = HEAD_FILL;
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });
  sheets.forEach((sh, i) => {
    const row = ws.addRow([i + 1, { text: names[i]!, hyperlink: sheetLink(names[i]!) }, sheetKind(sh)]);
    row.getCell(2).font = { underline: true, color: { argb: LINK_COLOUR } };
    row.getCell(1).alignment = { horizontal: 'center' };
  });
  ws.getColumn(1).width = 7;
  ws.getColumn(2).width = Math.min(60, Math.max(18, ...names.map((n) => n.length + 4)));
  ws.getColumn(3).width = 38;
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  polishSheet(ws, false);
  // Nothing in the Index can be changed (the links stay clickable): it is protected without selecting being blocked.
  void ws.protect(hash ? '' : (password ?? ''), { selectLockedCells: true, selectUnlockedCells: true });
  const prot = (ws as unknown as { sheetProtection?: object | null }).sheetProtection;
  if (hash && prot) Object.assign(prot, hash);
}

/**
 * Cell A1 of a worksheet becomes the link back to the Index: its own text stays (and becomes the link text); an empty A1 shows "Index".
 * A number, date or formula in A1 is left alone. In a protected file A1 is unlocked, because a locked cell cannot be clicked there.
 */
function addBackLink(ws: ExcelJSType.Worksheet, indexName: string, unlock: boolean): void {
  const cell = ws.getCell(1, 1);
  const v = cell.value as unknown;
  let text: string | null;
  if (v === null || v === undefined || v === '') text = '';
  else if (typeof v === 'string') text = v;
  else if (typeof v === 'object' && Array.isArray((v as { richText?: unknown }).richText)) text = (v as { richText: { text: string }[] }).richText.map((t) => t.text).join('');
  else text = null;
  if (text === null) return;
  cell.value = { text: text || 'Index', hyperlink: sheetLink(indexName) };
  cell.font = { ...(cell.font ?? {}), underline: true, color: { argb: LINK_COLOUR } };
  if (unlock) cell.protection = { locked: false };
}

// ---- hidden IDs, so a copy that comes back by e-mail can be checked against the master -------------
/** Name of the very-hidden sheet that lists the workbook, the sheets and the column ids. */
export const BHQ_SHEET = '__bhq';
/** Prefix of the hidden per-row cell: `bhq:<master sheet id>:<row id>`. */

/** One hidden, locked column at the right end of the sheet that holds the id of each row. Returns its 0-based index. */
function writeIdSheet(ws: ExcelJSType.Worksheet, vendorWorkbookId: string, sheets: ExportSheet[], names: string[], indexName: string | null = null): void {
  ws.addRow(['bhq', 1, vendorWorkbookId]);
  if (indexName) ws.addRow(['index', indexName]); // the Index worksheet holds no answers: a returned file is read without it
  sheets.forEach((sh, i) => {
    if (!sh.sheetId) return;
    ws.addRow(['sheet', sh.sheetId, names[i], 0]);
    sh.columns.forEach((c, ci) => ws.addRow(['col', sh.sheetId, ci, c.id]));
  });
  ws.state = 'veryHidden';
}

/** Number formats that show a padlock after a heading's text without changing the cell's value (closed = locked column, open = the viewer fills it in). */
const LOCK_FORMAT = '@" \u{1F512}"';
const OPEN_FORMAT = '@" \u{1F513}"';

/**
 * Locks the worksheet the way the app does: a cell stays editable only where `effectiveCellAccess` says the viewer may edit it
 * (locked row, master-owned column, or a cell override make it read-only). Without `hash` there is no password, so it only guards
 * against accidental edits (anyone can use Review > Unprotect Sheet); with `hash` Excel asks for the Admin's password.
 * Locked cells cannot be selected at all, so the viewer cannot copy them (nor use Select All to copy the sheet).
 */
async function protectSheet(ws: ExcelJSType.Worksheet, sh: ExportSheet, canEdit: boolean, hash?: ExcelProtection, password?: string): Promise<void> {
  const byPos = new Map(sh.cells.map((c) => [`${c.r}|${c.c}`, c]));
  const nCols = Math.max(sh.columns.length, ...sh.cells.map((c) => c.c + 1), 0);
  const nRows = Math.max(sh.rows.length, ...sh.cells.map((c) => c.r + 1), 0);
  const headRows = Math.max(1, sh.config?.freezeRows ?? 0);
  const open = new Set<number>(); // columns where the viewer may edit at least one cell
  for (let r = 0; r < nRows; r++) {
    const row = sh.rows[r];
    if (!row) continue;
    for (let c = 0; c < nCols; c++) {
      const col = sh.columns[c];
      if (!col) continue;
      const p = byPos.get(`${r}|${c}`)?.p ?? null;
      if (canEdit && effectiveCellAccess(col, row, p).editable) {
        ws.getCell(r + 1, c + 1).protection = { locked: false };
        if (r >= headRows) open.add(c);
      }
    }
  }
  // The last column, when its heading has "JSW" in it (the Admin's comment column), is handed over open: every cell below the heading can be written in.
  const lastC = nCols - 1;
  if (lastC >= 0) {
    const headText = `${sh.columns[lastC]?.header ?? ''} ${typeof ws.getCell(1, lastC + 1).value === 'string' ? (ws.getCell(1, lastC + 1).value as string) : ''}`;
    if (/jsw/i.test(headText)) {
      for (let r = headRows; r < nRows; r++) {
        if (!sh.rows[r]) continue;
        ws.getCell(r + 1, lastC + 1).protection = { locked: false };
        open.add(lastC);
      }
    }
  }
  // The padlock is shown in the column heading only: closed where the column is locked, open where the viewer may fill it in. The heading text itself is unchanged.
  for (let c = 0; c < nCols; c++) {
    const head = ws.getCell(1, c + 1);
    if (typeof head.value === 'string' && head.value !== '' && (!head.numFmt || head.numFmt === 'General' || head.numFmt === '@')) head.numFmt = open.has(c) ? OPEN_FORMAT : LOCK_FORMAT;
  }
  await ws.protect(hash ? '' : (password ?? ''), { selectLockedCells: false, selectUnlockedCells: true, formatColumns: true, formatRows: true }); // column widths and row heights stay adjustable on a locked sheet // locked cells cannot even be selected, so they cannot be copied out
  const prot = (ws as unknown as { sheetProtection?: object | null }).sheetProtection;
  if (hash && prot) Object.assign(prot, hash); // the same password hash as Excel would write
}

// ============================================================ finishing touches for every download
const THIN_SIDE = { style: 'thin', color: { argb: 'FFBFBFBF' } } as const;

const textOf = (v: ExcelJSType.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return '2026-01-01';
  if (typeof v === 'object') {
    const o = v as unknown as Record<string, unknown>;
    if ('richText' in o && Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join('');
    if ('result' in o) return o.result === null || o.result === undefined ? '' : String(o.result);
    if ('text' in o) return String(o.text);
    return '';
  }
  return String(v);
};

/**
 * Applied to every worksheet of every Excel download:
 *  - every cell of the used area gets a thin border where it has none (borders already in the view are kept as they are);
 *  - row heights grow to fit wrapped text (never smaller than the height in the view);
 *  - column widths: `fitColumns` widens columns whose text does not fit (reports); the workbook exports keep the widths of the view.
 * Colours, fonts and merges are untouched.
 */
function polishSheet(ws: ExcelJSType.Worksheet, fitColumns: boolean): void {
  let lastRow = 0;
  ws.eachRow({ includeEmpty: false }, (row, rn) =>
    row.eachCell({ includeEmpty: false }, (cell) => {
      const filled = (cell.fill as { type?: string } | undefined)?.type === 'pattern';
      if (textOf(cell.value) !== '' || filled) lastRow = Math.max(lastRow, rn);
    }),
  );
  if (!lastRow) return;
  const nCols = ws.columnCount;
  const widthOf = (c: number) => ws.getColumn(c).width ?? 8.43;
  if (fitColumns) {
    for (let c = 1; c <= nCols; c++) {
      let longest = 0;
      for (let r = 1; r <= lastRow; r++) {
        const cell = ws.getCell(r, c);
        if (cell.isMerged || cell.alignment?.wrapText) continue;
        for (const line of textOf(cell.value).split('\n')) longest = Math.max(longest, line.length * (cell.font?.bold ? 1.1 : 1));
      }
      ws.getColumn(c).width = Math.min(60, Math.max(widthOf(c), Math.ceil(longest * 1.05) + 2));
    }
  }
  for (let r = 1; r <= lastRow; r++) {
    let needed = 0;
    for (let c = 1; c <= nCols; c++) {
      const cell = ws.getCell(r, c);
      const border = { ...(cell.border ?? {}) } as Record<string, unknown>;
      for (const side of ['top', 'left', 'bottom', 'right']) if (!border[side]) border[side] = THIN_SIDE;
      cell.border = border as unknown as ExcelJSType.Borders;
      if (cell.isMerged) continue;
      const size = cell.font?.size ?? 11;
      const text = textOf(cell.value);
      if (!text) continue;
      // Rows fit their text: any text cell wraps (otherwise Excel leaves long or multi-line text on one clipped line).
      if (typeof cell.value === 'string' && !cell.alignment?.wrapText) cell.alignment = { ...(cell.alignment ?? {}), wrapText: true };
      const perLine = Math.max(1, Math.floor(widthOf(c) * (11 / size) * 0.95));
      const lines = cell.alignment?.wrapText ? text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0) : 1;
      needed = Math.max(needed, lines * size * 1.4 + 3);
    }
    const row = ws.getRow(r);
    const current = row.height ?? 0;
    if (needed > Math.max(current, 15.5)) row.height = Math.min(409, Math.ceil(needed));
    else if (!current) row.height = Math.max(15, Math.ceil(needed)); // no height in the view: fit the text
  }
}

// ============================================================ comparison report
const FILL = {
  differ: 'FFFEF3C7',
  lowest: 'FFD1FAE5',
  highest: 'FFFFE4E6',
  pending: 'FFFEE2E2',
} as const;

const cellValue = (v: CellScalar): string | number | boolean | null => v;

export async function buildComparisonXlsx(cmp: Comparison, options: ComparisonExportOptions, exportedBy?: string): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BHQ Vendor Management';
  wb.created = new Date();
  const wanted = ['Summary', ...(options.lines !== 'none' ? ['Comparison'] : []), ...(options.pending ? ['Pending fields'] : [])];
  const names = excelSheetNames(options.summary ? wanted : wanted.slice(1));
  let ni = 0;
  const vendors = cmp.vendors;

  if (options.summary) {
    const ws = wb.addWorksheet(names[ni++]!);
    ws.getCell('A1').value = `Vendor comparison: ${cmp.master.name}`;
    ws.getCell('A1').font = { bold: true, size: 14 };
    const facts: [string, string][] = [
      ['Master workbook', `${cmp.master.name} (${cmp.master.code})`],
      ['Category', `${cmp.master.categoryName} (${cmp.master.categoryCode})`],
      ['Vendors compared', String(vendors.length)],
      ['Fields compared', String(cmp.totals.lines)],
      ['Fields with different answers', String(cmp.totals.different)],
      ['Fields not answered by every vendor', String(cmp.lines.filter((l) => l.values.some((v) => v === null)).length)],
      ['Exported', new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC'],
      ...(exportedBy ? ([['Exported by', exportedBy]] as [string, string][]) : []),
    ];
    facts.forEach(([k, v], i) => {
      ws.getCell(3 + i, 1).value = k;
      ws.getCell(3 + i, 1).font = { bold: true };
      ws.getCell(3 + i, 2).value = v;
    });
    let r = 4 + facts.length;
    const head = ['Vendor', 'Code', 'Workbook', 'Status', 'Submission', 'Completion %', 'Fields answered', 'Fields to fill', 'Mandatory pending'];
    head.forEach((h, i) => {
      const c = ws.getCell(r, i + 1);
      c.value = h;
      c.font = HEAD_FONT;
      c.fill = HEAD_FILL;
    });
    r++;
    for (const v of vendors) {
      const row = [v.vendorName, v.vendorCode, v.workbookCode, STATUS_TEXT[v.status] ?? v.status, v.submission ? `Round ${v.submission.round}: ${v.submission.status.toLowerCase()}` : '-', v.completionPct / 100, v.filledCells, v.inputCells, v.pendingRequired];
      row.forEach((x, i) => (ws.getCell(r, i + 1).value = x as string | number));
      ws.getCell(r, 6).numFmt = '0%';
      if (v.pendingRequired > 0) ws.getCell(r, 9).font = { color: { argb: 'FFB91C1C' }, bold: true };
      r++;
    }
    [30, 14, 22, 18, 22, 14, 16, 14, 18].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  }

  if (options.lines !== 'none') {
    const ws = wb.addWorksheet(names[ni++]!);
    const lines = options.lines === 'differences' ? cmp.lines.filter((l) => l.diff === 'different') : cmp.lines;
    const head = ['Item', 'Worksheet', 'Row', 'Field', 'Mandatory', ...vendors.map((v) => `${v.vendorName} (${v.vendorCode})`), 'Result'];
    head.forEach((h, i) => {
      const c = ws.getCell(1, i + 1);
      c.value = h;
      c.font = HEAD_FONT;
      c.fill = HEAD_FILL;
      c.alignment = { wrapText: true, vertical: 'middle' };
    });
    lines.forEach((l, li) => writeComparisonLine(ws, l, li + 2, vendors));
    [34, 16, 7, 24, 11].forEach((w, i) => (ws.getColumn(i + 1).width = w));
    vendors.forEach((_, i) => (ws.getColumn(6 + i).width = 22));
    ws.getColumn(6 + vendors.length).width = 18;
    ws.views = [{ state: 'frozen', xSplit: 4, ySplit: 1 }];
    if (lines.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: lines.length + 1, column: head.length } };
  }

  if (options.pending) {
    const ws = wb.addWorksheet(names[ni]!);
    const head = ['Vendor', 'Workbook', 'Worksheet', 'Row', 'Item', 'Field', 'Mandatory'];
    head.forEach((h, i) => {
      const c = ws.getCell(1, i + 1);
      c.value = h;
      c.font = HEAD_FONT;
      c.fill = HEAD_FILL;
    });
    comparisonPending(cmp).forEach((p, i) => {
      [p.vendorName, p.workbookCode, p.sheetName, p.row, p.item, p.field, p.mandatory ? 'Yes' : 'No'].forEach((v, k) => (ws.getCell(i + 2, k + 1).value = v));
    });
    [28, 22, 16, 7, 34, 24, 11].forEach((w, i) => (ws.getColumn(i + 1).width = w));
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }
  wb.worksheets.forEach((ws) => polishSheet(ws, true));
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

function writeComparisonLine(ws: ExcelJSType.Worksheet, l: ComparisonLine, rowNo: number, vendors: ComparisonVendor[]) {
  const item = lineItem(l);
  [item, l.sheetName, l.row, l.field, l.required ? 'Yes' : 'No'].forEach((v, i) => (ws.getCell(rowNo, i + 1).value = v));
  l.values.forEach((v, i) => {
    const c = ws.getCell(rowNo, 6 + i);
    if (v === null) {
      c.value = 'pending';
      c.font = { color: { argb: 'FFB91C1C' }, italic: true };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL.pending } };
    } else {
      c.value = cellValue(v);
      if (l.lowest.includes(i)) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL.lowest } };
      else if (l.highest.includes(i)) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL.highest } };
    }
    c.alignment = { wrapText: true, vertical: 'top' };
  });
  const result = ws.getCell(rowNo, 6 + vendors.length);
  result.value = diffLabel(l.diff);
  if (l.diff === 'different') {
    for (let i = 1; i <= 5; i++) ws.getCell(rowNo, i).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL.differ } };
    result.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL.differ } };
    result.font = { bold: true };
  }
}
