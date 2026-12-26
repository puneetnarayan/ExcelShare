import { z } from 'zod';

export const comparisonOverviewQuerySchema = z.object({
  categoryId: z.uuid().optional(),
  vendorId: z.uuid().optional(),
});

export const comparisonQuerySchema = z.object({
  /** Comma-separated vendor ids; omitted = every vendor assigned to the workbook. */
  vendorIds: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined))
    .pipe(z.array(z.uuid()).max(100).optional()),
  sheetId: z.uuid().optional(),
});

export type CompareValue = string | number | boolean | null;

export interface ComparisonOverviewRow {
  masterWorkbookId: string;
  name: string;
  code: string;
  status: string;
  categoryId: string;
  categoryCode: string;
  categoryName: string;
  vendorCount: number;
  notStarted: number;
  inProgress: number;
  submitted: number;
  accepted: number;
  reopened: number;
  /** Every assigned vendor with the status of its workbook (names for the overview table). */
  vendors: { vendorId: string; vendorWorkbookId: string; code: string; name: string; status: string }[];
}

export interface ComparisonVendor {
  vendorWorkbookId: string;
  vendorId: string;
  vendorCode: string;
  vendorName: string;
  workbookCode: string;
  fileName: string;
  status: string;
  submission: { round: number; status: string; submittedAt: string } | null;
  lastActivityAt: string | null;
  /** Fields the vendor can fill (visible + editable), across the compared worksheets. */
  inputCells: number;
  filledCells: number;
  completionPct: number;
  requiredCells: number;
  requiredFilled: number;
  /** Required fields still empty. */
  pendingRequired: number;
  /** Rows with something for the vendor to fill, and how many of them end in "Point closed" written by the Admin. */
  rowsTotal: number;
  rowsClosed: number;
}

export type LineDiff = 'same' | 'different' | 'partial' | 'empty';

export interface ComparisonLine {
  sheetId: string;
  sheetName: string;
  rowId: string;
  columnId: string;
  /** 1-based, as the vendor sees it. */
  row: number;
  field: string;
  dataType: string;
  required: boolean;
  /** Master values of the same row (item names, specifications) to identify the line. */
  context: { header: string; value: CompareValue }[];
  /** One entry per vendor, in the order of `vendors`. */
  values: CompareValue[];
  diff: LineDiff;
  /** Numeric fields: indexes (into `vendors`) of the lowest / highest value when values differ. */
  lowest: number[];
  highest: number[];
}

/** One row of the Excel-style comparison: the master's frozen (identifier) cells, then the last 3 filled cells of each vendor. */
export interface ComparisonGridCell {
  v: CompareValue;
  header: string;
  /** Key into the sheet's `styles` (the master's own formatting of this cell). */
  s?: string | null;
  /** Master content changed after this vendor was allotted (bright yellow). */
  changed?: boolean;
  /** Content edited or added after the Admin's last decision on this vendor's file (or since allotment). */
  edited?: boolean;
  /** The value was written by the Admin (or is master content), not typed by the vendor. */
  byAdmin?: boolean;
  /** Where the value is saved when the Admin edits it in the comparison: the column, the response version, and whether it can be saved (false: that row / column is not part of this vendor's workbook). */
  columnId?: string;
  ver?: number;
  editable?: boolean;
}
export interface ComparisonGridRow {
  /** Master row id (for saving the Admin's review cell). */
  rowId?: string;
  /** The Admin review cell of each vendor (same order as `vendors`); `ver` is the response version for autosave. */
  reviews?: ({ v: CompareValue; ver: number } | null)[];
  /** Every added Admin / vendor column: `added[column][vendor]` (same order as `ComparisonGridSheet.added` and `vendors`); null = does not apply to that vendor. */
  added?: (({ v: CompareValue; ver: number } | null)[])[];
  /** The vendor comment column of each vendor (same order as `vendors`), read-only here: vendors write in it. */
  comments?: CompareValue[];
  frozen: CompareValue[];
  /** Master styles / changed flags of the frozen cells (same order as `frozen`). */
  frozenStyles?: (string | null)[];
  frozenChanged?: boolean[];
  /** One list per vendor (same order as `vendors`): up to 5 cells with content, the last ones of the row, in row order. */
  vendors: ComparisonGridCell[][];
  /** Per vendor: empty cells of this row the Admin can fill in the comparison, in row order: [index into the sheet's `fillable`, response version]. */
  empty?: [number, number][][];
}
export interface ComparisonGridSheet {
  /** The columns `ComparisonGridRow.empty` refers to. */
  fillable?: { columnId: string; header: string }[];
  sheetId: string;
  sheetName: string;
  frozenHeaders: string[];
  /** True when the master has no frozen columns, so the first column is used to identify rows. */
  frozenFallback: boolean;
  /** The Admin's review column of this worksheet, when one has been added. */
  review?: { columnId: string; header: string; /** Each vendor's date: when the Admin approved / asked for changes on that vendor's submission (empty until then). */ dates?: string[] } | null;
  /** The vendor comment column of this worksheet, when one has been added; `dates` = each vendor's submission date (dd-mm-yy hh:mm, empty until submitted). */
  comment?: { columnId: string; header: string; dates: string[] } | null;
  /** Every added Admin / vendor column of this worksheet, in column order; `dates` = each vendor's date (empty until it happens). */
  added?: { columnId: string; kind: 'admin' | 'vendor'; header: string; forVendors: string[] | null; dates: string[] }[];
  /** The master's cell styles used by this worksheet, by key. */
  styles?: Record<string, Record<string, unknown>>;
  /** Widths (px) of the frozen columns in the master. */
  frozenWidths?: number[];
  rows: ComparisonGridRow[];
  truncated: boolean;
}

export interface Comparison {
  master: { id: string; name: string; code: string; status: string; categoryCode: string; categoryName: string };
  sheets: { id: string; name: string }[];
  /** Every vendor assigned to this workbook (for the vendor filter). */
  assigned: { vendorId: string; code: string; name: string }[];
  vendors: ComparisonVendor[];
  lines: ComparisonLine[];
  /** Excel-style view, one entry per worksheet. */
  grid: ComparisonGridSheet[];
  totals: { lines: number; different: number; partial: number; same: number; empty: number };
  truncated: boolean;
}

/** Audit record of a file download (the file itself is built in the browser from data the Admin may already read). */
export const exportLogSchema = z.object({
  kind: z.enum(['master_workbook', 'vendor_workbook', 'comparison']),
  id: z.uuid(),
  format: z.enum(['xlsx', 'pdf']),
  fileName: z.string().trim().max(200).optional(),
});
export type ExportLogInput = z.infer<typeof exportLogSchema>;
