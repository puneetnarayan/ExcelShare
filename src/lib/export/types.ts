import type { ExcelProtection } from '../../../shared/schemas/excel-password.js';
import type { CellScalar } from '../../../shared/cell-values.js';
import type { CellSettings, DocColumn, DocRow, SheetConfig } from '../../../shared/sheet-document.js';
import type { DocImage } from '../../../shared/sheet-images.js';

/** One worksheet to export. Both the master SheetDocument and the vendor document fit this shape. */
export interface ExportSheet {
  name: string;
  /** The master sheet this sheet comes from (vendor workbooks): lets a returned Excel file be matched back to it. */
  sheetId?: string;
  columns: DocColumn[];
  rows: DocRow[];
  cells: { r: number; c: number; v: CellScalar; f?: string | null | undefined; s?: string | null | undefined; p?: CellSettings | null | undefined }[];
  styles: Record<string, Record<string, unknown>>;
  config: SheetConfig;
  /** Pictures placed in the worksheet (Excel only; the PDF does not carry them). */
  images?: DocImage[];
  /** An extra worksheet added for one vendor only (shown as such in the Index). */
  extra?: boolean;
}

export interface ExportInfo {
  title: string;
  /** Label / value pairs shown at the top of the info sheet and the first PDF page. */
  facts: [string, string][];
}

export interface WorkbookExport {
  info: ExportInfo;
  sheets: ExportSheet[];
}

export interface ExportOptions {
  /** Excel only: the first worksheet is an Index with a link to every worksheet, and cell A1 of each worksheet links back to it. */
  index?: boolean;
  /** Add an "Export info" sheet (xlsx) describing the workbook and each column (owner, mandatory, options). */
  infoSheet: boolean;
  /**
   * Excel only: protect each worksheet (no password) so the cells the app does not let the viewer edit are locked in the file.
   * `canEdit: false` locks every cell (read-only workbook, e.g. frozen or submitted).
   */
  /** Vendor workbooks: hidden row / column IDs are written into the file so a returned copy can be checked against the master. */
  embedIds?: { vendorWorkbookId: string };
  protect?: { canEdit: boolean; /** Admin sending the file on: the plain password (Excel hashes it). */ password?: string; /** Salted hash of the Admin's password for this file (never the password). */ hash?: ExcelProtection };
}
