import { z } from 'zod';
import { COLUMN_DATA_TYPES, COLUMN_OWNERS } from './constants.js';
import { isValidIsoDate, type CellScalar } from './cell-values.js';
import type { DocImage } from './sheet-images.js';

/*
 * The "sheet document" is the wire format between the spreadsheet editor and the server.
 * It is shared so the browser and the server apply exactly the same permission and
 * validation rules; the SERVER is always the authority.
 *
 * Identity: every row and column carries a client-generated UUID (new items) or its stored
 * UUID (existing items). Cells are addressed by index into the posted row/column lists, which
 * keeps the payload small; the server resolves them to ids.
 */

export const MAX_SHEET_CELLS = 60_000;
export const MAX_STYLES_PER_SHEET = 2_000;
export const MAX_STYLE_BYTES = 2_000;
export const MAX_SHEET_DOCUMENT_BYTES = 3_800_000;
export const MAX_FORMULA_LENGTH = 8_192;
export const MAX_MERGES = 5_000;
export const MAX_LIST_OPTIONS = 100;

const scalar = z.union([z.string().max(20_000), z.number().refine(Number.isFinite, 'Must be a finite number'), z.boolean(), z.null()]);
const isoDate = z.string().refine(isValidIsoDate, 'Use YYYY-MM-DD');

// ---- validation rules (data validation) ------------------------------------------------------
export const validationRuleSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('list'),
    options: z.array(z.string().trim().min(1).max(200)).min(1).max(MAX_LIST_OPTIONS),
  }),
  z.object({
    type: z.literal('number'),
    min: z.number().optional(),
    max: z.number().optional(),
    integer: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('text'),
    minLength: z.number().int().min(0).max(20_000).optional(),
    maxLength: z.number().int().min(1).max(20_000).optional(),
  }),
  z.object({
    type: z.literal('date'),
    min: isoDate.optional(),
    max: isoDate.optional(),
  }),
]);
export type ValidationRule = z.infer<typeof validationRuleSchema>;

/** Returns an error message, or null when the (non-empty) value satisfies the rule. Empty values pass. */
export function checkValidationRule(rule: ValidationRule, value: CellScalar): string | null {
  if (value === null || value === undefined || value === '') return null;
  switch (rule.type) {
    case 'list':
      return typeof value === 'string' && rule.options.includes(value) ? null : 'Pick one of the listed options';
    case 'number': {
      if (typeof value !== 'number') return 'A number is expected';
      if (rule.integer && !Number.isInteger(value)) return 'A whole number is expected';
      if (rule.min !== undefined && value < rule.min) return `Must be at least ${rule.min}`;
      if (rule.max !== undefined && value > rule.max) return `Must be at most ${rule.max}`;
      return null;
    }
    case 'text': {
      const s = typeof value === 'string' ? value : String(value);
      if (rule.minLength !== undefined && s.length < rule.minLength) return `At least ${rule.minLength} characters`;
      if (rule.maxLength !== undefined && s.length > rule.maxLength) return `At most ${rule.maxLength} characters`;
      return null;
    }
    case 'date': {
      if (typeof value !== 'string' || !isValidIsoDate(value)) return 'A valid date (YYYY-MM-DD) is expected';
      if (rule.min !== undefined && value < rule.min) return `Not before ${rule.min}`;
      if (rule.max !== undefined && value > rule.max) return `Not after ${rule.max}`;
      return null;
    }
  }
}

// ---- per-cell settings ----------------------------------------------------------------------
export const cellSettingsSchema = z
  .object({
    vendorEditable: z.boolean().optional(),
    required: z.boolean().optional(),
    defaultValue: scalar.optional(),
    validation: validationRuleSchema.nullable().optional(),
    visible: z.boolean().optional(),
  })
  .strict();
export type CellSettings = z.infer<typeof cellSettingsSchema>;

// ---- document parts -------------------------------------------------------------------------
export const docColumnSchema = z.object({
  id: z.uuid(),
  header: z.string().trim().max(200),
  dataType: z.enum(COLUMN_DATA_TYPES),
  owner: z.enum(COLUMN_OWNERS),
  isRequired: z.boolean(),
  visibleToVendors: z.boolean(),
  width: z.number().int().min(24).max(2000),
  choices: z.array(z.string().trim().min(1).max(200)).max(MAX_LIST_OPTIONS),
  defaultValue: scalar,
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  validation: validationRuleSchema.nullable(),
  /** Read-only, computed by the server when a document is loaded (ignored on save): when this column was created or last changed. */
  changedAt: z.string().nullable().optional(),
  /** Read-only, set by the server for added Admin / vendor columns: when the column was created (the date of its header is looked up from here). */
  addedAt: z.string().nullable().optional(),
  /** 'submitted' when the last work in this column was handed in; changedAt is then the submission date. */
  changedKind: z.enum(['changed', 'submitted']).nullable().optional(),
  /** Admin's view of a vendor workbook only: true when the vendor cannot edit this column (the Admin still can). */
  vendorLocked: z.boolean().optional(),
  /** Read-only, set by the server: the Admin's review column (per-vendor comments / "Point closed" written from Compare). */
  adminReview: z.boolean().optional(),
  /** A column the Admin added for the vendors' comments; "{{date}}" in its header shows the vendor's submission date. */
  vendorComment: z.boolean().optional(),
  /** An added Admin / vendor column that belongs to the listed vendors only (their ids); absent = every vendor. */
  forVendors: z.array(z.string()).optional(),
});
export type DocColumn = z.infer<typeof docColumnSchema>;

export const docRowSchema = z.object({
  id: z.uuid(),
  height: z.number().int().min(10).max(1000).nullable(),
  vendorEditable: z.boolean().nullable(),
  isRequired: z.boolean(),
  allowVendorDelete: z.boolean(),
  isLocked: z.boolean(),
  /** Read-only, computed by the server when a document is loaded (ignored on save). */
  changedAt: z.string().nullable().optional(),
  changedKind: z.enum(['changed', 'submitted']).nullable().optional(),
  vendorLocked: z.boolean().optional(),
});
export type DocRow = z.infer<typeof docRowSchema>;

export const docCellSchema = z.object({
  r: z.number().int().min(0),
  c: z.number().int().min(0),
  /** Cached/typed value. */
  v: scalar,
  /** Formula text (starts with "="), when the cell holds a formula. */
  f: z.string().max(MAX_FORMULA_LENGTH).nullable().optional(),
  /** Key into `styles`. */
  s: z.string().max(40).nullable().optional(),
  p: cellSettingsSchema.nullable().optional(),
});
export type DocCell = z.infer<typeof docCellSchema>;

export const sheetConfigSchema = z.object({
  merges: z
    .array(
      z.object({
        r1: z.number().int().min(0),
        r2: z.number().int().min(0),
        c1: z.number().int().min(0),
        c2: z.number().int().min(0),
      }),
    )
    .max(MAX_MERGES)
    .default([]),
  freezeRows: z.number().int().min(0).max(1000).default(0),
  freezeColumns: z.number().int().min(0).max(1000).default(0),
});
export type SheetConfig = z.infer<typeof sheetConfigSchema>;

const styleObject = z.record(z.string(), z.unknown()).refine((o) => JSON.stringify(o).length <= MAX_STYLE_BYTES, 'Style is too large');

export const saveSheetDocumentSchema = z.object({
  /** The sheet revision this edit is based on. A mismatch is rejected (409) so nobody silently overwrites newer work. */
  baseRevision: z.number().int().min(0),
  columns: z.array(docColumnSchema).max(200),
  rows: z.array(docRowSchema).max(5000),
  /** Only cells that changed since the last save (or all of them for a new sheet). */
  cells: z.array(docCellSchema).max(MAX_SHEET_CELLS),
  styles: z
    .record(z.string().max(40), styleObject)
    .refine((s) => Object.keys(s).length <= MAX_STYLES_PER_SHEET, 'Too many distinct styles'),
  config: sheetConfigSchema,
});
export type SaveSheetDocumentInput = z.infer<typeof saveSheetDocumentSchema>;

export interface SheetDocument {
  sheetId: string;
  workbookId: string;
  name: string;
  revision: number;
  columns: DocColumn[];
  rows: DocRow[];
  /** Every non-empty cell of the sheet. */
  cells: DocCell[];
  styles: Record<string, Record<string, unknown>>;
  config: SheetConfig;
  /** Cells whose content changed after the first publication (shown bright yellow to the Admin). */
  changed?: { r: number; c: number }[];
  /** Pictures placed in the worksheet (read-only for everyone). */
  images?: DocImage[];
  /** True for an extra worksheet that belongs to one vendor workbook only (see server/services/extra-sheets.ts). */
  extra?: boolean;
}

// ---- permissions ----------------------------------------------------------------------------
export interface CellAccess {
  visible: boolean;
  editable: boolean;
  required: boolean;
}

/**
 * The single source of truth for what a VENDOR may do with one cell.
 *   hidden column / hidden cell  -> not visible, not editable
 *   locked row                   -> visible, never editable
 *   otherwise                    -> cell override, else row override, else "column belongs to vendors"
 */
export function effectiveCellAccess(
  column: Pick<DocColumn, 'owner' | 'visibleToVendors' | 'isRequired'>,
  row: Pick<DocRow, 'isLocked' | 'vendorEditable' | 'isRequired'>,
  cell?: CellSettings | null,
): CellAccess {
  const visible = column.visibleToVendors && cell?.visible !== false;
  if (!visible) return { visible: false, editable: false, required: false };
  const editable = !row.isLocked && (cell?.vendorEditable ?? row.vendorEditable ?? column.owner === 'VENDOR');
  const required = editable && (cell?.required ?? (row.isRequired || column.isRequired));
  return { visible: true, editable, required };
}

/** Validation that applies to a cell: the cell rule wins over the column rule. */
export function effectiveValidation(
  column: Pick<DocColumn, 'validation' | 'choices' | 'dataType'>,
  cell?: CellSettings | null,
): ValidationRule | null {
  if (cell?.validation) return cell.validation;
  if (column.validation) return column.validation;
  if (column.dataType === 'SELECT' && column.choices.length) return { type: 'list', options: column.choices };
  return null;
}

// ---- vendor view -----------------------------------------------------------------------------
export const MAX_VENDOR_EDITS_PER_REQUEST = 2_000;

export const vendorEditSchema = z.object({
  rowId: z.uuid(),
  columnId: z.uuid(),
  value: scalar,
  /** Formula text typed by the vendor, if any. Never required. */
  formula: z.string().max(MAX_FORMULA_LENGTH).startsWith('=').nullable().optional(),
  /** The response version the editor last saw (0 or omitted = the cell had no response yet). */
  expectedVersion: z.number().int().min(0).optional(),
});
export const saveVendorResponsesSchema = z.object({
  edits: z.array(vendorEditSchema).min(1).max(MAX_VENDOR_EDITS_PER_REQUEST),
});
export type SaveVendorResponsesInput = z.infer<typeof saveVendorResponsesSchema>;

export interface VendorCell extends DocCell {
  /** Version of the vendor's own response in this cell (absent when they have not answered). */
  ver?: number;
}
export interface VendorSheetDocument {
  vendorWorkbookId: string;
  masterSheetId: string;
  name: string;
  /** False when the workbook is submitted/accepted or the viewer may not write (e.g. an Admin preview). */
  canEdit: boolean;
  columns: DocColumn[];
  rows: DocRow[];
  cells: VendorCell[];
  styles: Record<string, Record<string, unknown>>;
  config: SheetConfig;
  /** Cells the Admin changed in the master after this file was allotted (bright yellow). */
  changed?: { r: number; c: number }[];
  /** Colour (hex) for the cells this vendor changes. */
  changeColour?: string;
  /** Admin view only: cells the vendor wrote or changed since the Admin's last decision on this file (shown in the vendor's colour). */
  edited?: { r: number; c: number }[];
  /** Pictures placed in the worksheet (read-only). */
  images?: DocImage[];
  /** True for an extra worksheet added for this vendor only. */
  extra?: boolean;
}
