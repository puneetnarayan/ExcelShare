import { z } from 'zod';
import { COLUMN_DATA_TYPES, COLUMN_OWNERS, WORKBOOK_STATUSES } from '../constants.js';
import type { CellScalar } from '../cell-values.js';
import type { ColumnDataType, ColumnOwner, WorkbookStatus } from '../constants.js';

/** Size limits keep a whole sheet loadable in one request and the editor responsive. */
export const MAX_SHEETS_PER_WORKBOOK = 50;
export const MAX_COLUMNS_PER_SHEET = 200;
export const MAX_ROWS_PER_SHEET = 5000;
export const MAX_ROWS_PER_REQUEST = 100;
export const MAX_CHOICES = 100;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();
const archivedFlag = z.boolean().optional();
const atLeastOne = (v: object) => Object.keys(v).length > 0;
const REQUIRE_ONE = 'Provide at least one field to change';

// ---- workbooks ---------------------------------------------------------------------------
export const workbookNameSchema = z.string().trim().min(2, 'Name must be at least 2 characters').max(200);

export const createWorkbookSchema = z.object({
  name: workbookNameSchema,
  description: optionalText(2000),
  categoryId: z.uuid(),
});
export type CreateWorkbookInput = z.infer<typeof createWorkbookSchema>;

export const updateWorkbookSchema = z
  .object({
    name: workbookNameSchema.optional(),
    /** Workbook code (a label; every link uses stable ids). */
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,60}$/, 'Use 2-60 characters: A-Z, 0-9 and underscore').optional(),
    description: optionalText(2000),
    categoryId: z.uuid().optional(),
    /** true = archive, false = restore. Nothing is ever deleted. */
    archived: archivedFlag,
    /** true = publish the current working copy (DRAFT -> PUBLISHED, or a new published version); false = unpublish (back to DRAFT, nothing is deleted). */
    publish: z.boolean().optional(),
  })
  .refine(atLeastOne, REQUIRE_ONE);
export type UpdateWorkbookInput = z.infer<typeof updateWorkbookSchema>;

export const workbookListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  /** Omitted = every non-archived workbook; ALL also includes archived ones. */
  status: z.enum([...WORKBOOK_STATUSES, 'ALL']).optional(),
  categoryId: z.uuid().optional(),
});

// ---- sheets ------------------------------------------------------------------------------
const sheetName = z.string().trim().min(1, 'Name is required').max(100);
export const createSheetSchema = z.object({ name: sheetName });
export const updateSheetSchema = z.object({ name: sheetName.optional(), archived: archivedFlag }).refine(atLeastOne, REQUIRE_ONE);
export type UpdateSheetInput = z.infer<typeof updateSheetSchema>;

/** Complete, ordered list of the ACTIVE ids of the parent. Ids never change; only positions do. */
export const reorderSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(MAX_ROWS_PER_SHEET),
});
export type ReorderInput = z.infer<typeof reorderSchema>;

// ---- columns -----------------------------------------------------------------------------
const header = z.string().trim().min(1, 'Header is required').max(200);
const choices = z
  .array(z.string().trim().min(1, 'An option cannot be empty').max(200))
  .max(MAX_CHOICES)
  .refine((c) => new Set(c.map((x) => x.toLowerCase())).size === c.length, 'Options must be unique');
const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code, e.g. INR');
const width = z.number().int().min(24).max(2000);

export const createColumnSchema = z.object({
  header,
  dataType: z.enum(COLUMN_DATA_TYPES).default('TEXT'),
  owner: z.enum(COLUMN_OWNERS).default('MASTER'),
  isRequired: z.boolean().default(false),
  width: width.optional(),
  choices: choices.optional(),
  defaultValue: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  currency: currency.optional(),
});
export type CreateColumnInput = z.infer<typeof createColumnSchema>;

export const updateColumnSchema = z
  .object({
    header: header.optional(),
    dataType: z.enum(COLUMN_DATA_TYPES).optional(),
    owner: z.enum(COLUMN_OWNERS).optional(),
    isRequired: z.boolean().optional(),
    width: width.optional(),
    choices: choices.optional(),
    defaultValue: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
    currency: currency.optional(),
    archived: archivedFlag,
  })
  .refine(atLeastOne, REQUIRE_ONE);
export type UpdateColumnInput = z.infer<typeof updateColumnSchema>;

// ---- rows and cells ----------------------------------------------------------------------
export const createRowsSchema = z.object({
  count: z.number().int().min(1).max(MAX_ROWS_PER_REQUEST).default(1),
});
export const updateRowSchema = z.object({ archived: z.boolean() });

export const setCellSchema = z.object({
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  /** Optimistic concurrency: the cell version the editor last saw (0 = the cell did not exist). */
  expectedVersion: z.number().int().min(0).optional(),
});
export type SetCellInput = z.infer<typeof setCellSchema>;

// ---- response shapes shared with the UI ---------------------------------------------------
export interface MasterSheetSummary {
  id: string;
  workbookId: string;
  name: string;
  position: number;
  archived: boolean;
  columnCount: number;
  rowCount: number;
  /** Whether the worksheet has pictures (left out when that is not known). */
  pictures?: boolean;
}
export interface MasterColumn {
  id: string;
  sheetId: string;
  header: string;
  position: number;
  dataType: ColumnDataType;
  /** MASTER = only the Admin enters data; VENDOR = vendors will fill it in (future phases). */
  owner: ColumnOwner;
  isRequired: boolean;
  width: number;
  choices: string[];
  defaultValue: CellScalar;
  currency: string | null;
  archived: boolean;
}
export interface MasterCell {
  value: CellScalar;
  version: number;
}
export interface MasterRow {
  id: string;
  sheetId: string;
  position: number;
  archived: boolean;
  cells: Record<string, MasterCell>;
}
export interface SheetGrid {
  sheet: MasterSheetSummary;
  workbookStatus: WorkbookStatus;
  columns: MasterColumn[];
  rows: MasterRow[];
  limits: { columns: number; rows: number };
}

/** Flow: worksheets dropped on a package, given to every vendor it is allotted to. */
export const deliverSharedSheetsSchema = z.object({ sheetIds: z.array(z.uuid()).min(1).max(100) });
export interface DeliverSharedSheetsResult {
  /** Names of the vendors that have the worksheets now. */
  vendors: string[];
  /** Was submitted or approved; open for the vendor again. */
  reopened: string[];
  notReopened: string[];
  /** Frozen workbooks: the vendor sees the worksheets but cannot write until the Admin unfreezes. */
  frozen: string[];
}
