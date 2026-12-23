/**
 * The "Index" worksheet that opens every workbook: one row per worksheet (number, name, type). It is built here on the client,
 * is never stored, never saved and never exported as data (the Excel export writes its own Index), and cannot be edited.
 * Clicking a worksheet name opens that worksheet.
 */
export const INDEX_SHEET_ID = 'bhq-index-sheet';
export const INDEX_SHEET_NAME = 'Index';
export const INDEX_COLUMNS = 3;

export interface IndexEntry {
  /** The id of the worksheet inside the editor. */
  id: string;
  name: string;
  extra: boolean;
}

const FONT = { ff: 'Calibri', fs: 10 };
const HEAD = { ...FONT, bg: { rgb: '#1E3A5F' }, cl: { rgb: '#FFFFFF' }, ht: 2, vt: 2 };
const LINE = { s: 1, cl: { rgb: '#D0D7E2' } };
const BORDER = { t: LINE, b: LINE, l: LINE, r: LINE };
const NUM = { ...FONT, ...BORDER, ht: 2, vt: 2 };
const LINK = { ...FONT, ...BORDER, vt: 2, cl: { rgb: '#0563C1' }, ul: { s: 1 } };
const TEXT = { ...FONT, ...BORDER, vt: 2 };

type Cell = { v: string | number | null; s?: Record<string, unknown> };

/** The cells of the Index, keyed by row then column (header row first). */
export function indexCells(entries: IndexEntry[]): Record<number, Record<number, Cell>> {
  const out: Record<number, Record<number, Cell>> = {
    0: { 0: { v: 'No.', s: HEAD }, 1: { v: 'Worksheet', s: HEAD }, 2: { v: 'Type', s: HEAD } },
  };
  entries.forEach((e, i) => {
    out[i + 1] = {
      0: { v: i + 1, s: NUM },
      1: { v: e.name, s: LINK },
      2: { v: e.extra ? 'Extra sheet (added for this vendor)' : 'Master sheet', s: TEXT },
    };
  });
  return out;
}

/** The worksheet definition for the editor. */
export function buildIndexSheet(entries: IndexEntry[]) {
  return {
    id: INDEX_SHEET_ID,
    name: INDEX_SHEET_NAME,
    tabColor: '#1E3A5F',
    rowCount: Math.max(100, entries.length + 20),
    columnCount: 10,
    cellData: indexCells(entries),
    columnData: { 0: { w: 60 }, 1: { w: 340 }, 2: { w: 260 } },
    rowData: { 0: { h: 24 } },
    freeze: { xSplit: 0, ySplit: 1, startRow: 1, startColumn: 0 },
    showGridlines: 0,
  };
}

/** Rows of the Index (0 based, header excluded) -> the entry a click on the name column opens. */
export function indexTarget(entries: IndexEntry[], row: number, col: number): IndexEntry | undefined {
  if (col !== 1 || row < 1) return undefined;
  return entries[row - 1];
}

/** True for the editor commands that would change a worksheet (the Index refuses all of them). */
export const CHANGING_COMMAND = /set-range-values|clear-selection|paste|(^|\.)cut|delete|insert-(row|col|range)|remove-(row|col|sheet|range)|move-(range|rows|cols)|merge|auto-fill|set-(col|row|style|border|text-wrap|numfmt|frozen|range|font|bold|italic|underline|strike)|set-worksheet-(?!active)|sort|reorder|rename|text-to-column|add-worksheet-merge|numfmt|set-tab-color/i;
