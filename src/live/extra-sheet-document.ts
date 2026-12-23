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
