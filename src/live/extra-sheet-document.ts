import type { ImportedSheet } from './sheet/xlsx-import';

/** One worksheet of the dropped file as it is added to a vendor workbook: every column is a vendor column, nothing is locked. */
export function asExtraSheetDocument(s: ImportedSheet) {
  const d = s.doc;
  return {
    baseRevision: 0,
    columns: d.columns.map((c) => ({ ...c, owner: 'VENDOR' as const, isRequired: false, visibleToVendors: true })),
    rows: d.rows.map((r) => ({ ...r, isLocked: false, vendorEditable: null, isRequired: false, allowVendorDelete: false })),
    cells: d.cells,
    styles: d.styles as never,
    config: d.config,
  };
}

/** One worksheet of a file dropped on a package: a master worksheet. Everything is the Admin's and locked; vendors get their own comment column. */
export function asSharedSheetDocument(s: ImportedSheet) {
  const d = s.doc;
  return {
    baseRevision: 0,
    columns: d.columns.map((c) => ({ ...c, owner: 'MASTER' as const, isRequired: false, visibleToVendors: true })),
    rows: d.rows.map((r) => ({ ...r, isLocked: false, vendorEditable: null, isRequired: false, allowVendorDelete: false })),
    cells: d.cells,
    styles: d.styles as never,
    config: d.config,
  };
}

/**
 * Which worksheets of a dropped file are new for a vendor workbook: their places in the file. Names are compared without letter case or
 * spaces around them; the Index and the hidden list of ids made by the app are never offered.
 */
export function newSheetIndexes(inFile: { name: string }[], inWorkbook: { name: string }[]): number[] {
  const key = (n: string) => n.trim().toLowerCase();
  const have = new Set([...inWorkbook.map((s) => key(s.name)), 'index', '__bhq']);
  return inFile.flatMap((s, i) => (have.has(key(s.name)) ? [] : [i]));
}

/** An empty worksheet (added with the "+" next to the tabs of a vendor workbook): room to start with, open for the vendor and the Admin. */
export function blankSheetDocument(columns = 10, rows = 50) {
  return {
    baseRevision: 0,
    columns: Array.from({ length: columns }, () => ({ id: crypto.randomUUID(), header: '', dataType: 'TEXT' as const, owner: 'VENDOR' as const, isRequired: false, visibleToVendors: true, width: 120, choices: [], defaultValue: null, currency: null, validation: null })),
    rows: Array.from({ length: rows }, () => ({ id: crypto.randomUUID(), height: null, isLocked: false, vendorEditable: null, isRequired: false, allowVendorDelete: false })),
    cells: [],
    styles: {},
    config: { merges: [], freezeRows: 0, freezeColumns: 0 },
  };
}
