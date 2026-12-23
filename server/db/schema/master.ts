import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { archivedAt, cellValue, createdAt, pk, updatedAt } from './columns.js';
import { procurementCategories } from './catalog.js';
import { columnDataType, columnOwner, workbookStatus } from './enums.js';
import { users } from './identity.js';

/**
 * A master workbook defines the structure and master content for one procurement
 * category (e.g. BHQ_PLC_Master). Vendor workbooks are derived from it.
 *
 * Versioning: `current_version` is the latest PUBLISHED schema version (0 = never
 * published). Structural items carry `introduced_version` / `archived_version` so a
 * vendor workbook synced to version N knows exactly which rows/columns/sheets apply.
 */
export const masterWorkbooks = pgTable(
  'master_workbooks',
  {
    id: pk(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => procurementCategories.id, { onDelete: 'restrict' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    status: workbookStatus('status').notNull().default('DRAFT'),
    currentVersion: integer('current_version').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    uniqueIndex('master_workbooks_code_lower_uq').on(sql`lower(${t.code})`),
    index('master_workbooks_category_idx').on(t.categoryId),
    check('master_workbooks_version_chk', sql`${t.currentVersion} >= 0`),
  ],
);

/** Immutable ledger of published master versions. */
export const schemaVersions = pgTable(
  'schema_versions',
  {
    id: pk(),
    masterWorkbookId: uuid('master_workbook_id')
      .notNull()
      .references(() => masterWorkbooks.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    changeSummary: text('change_summary'),
    /** Structured list of structural/data changes included in this version. */
    changeSet: jsonb('change_set').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    publishedBy: uuid('published_by').references(() => users.id, { onDelete: 'restrict' }),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('schema_versions_workbook_version_uq').on(t.masterWorkbookId, t.version),
    check('schema_versions_version_chk', sql`${t.version} > 0`),
  ],
);

export const masterSheets = pgTable(
  'master_sheets',
  {
    id: pk(),
    masterWorkbookId: uuid('master_workbook_id')
      .notNull()
      .references(() => masterWorkbooks.id, { onDelete: 'restrict' }),
    /** Display name only - identity is the UUID, so renaming never breaks references. */
    name: text('name').notNull(),
    position: integer('position').notNull(),
    /** Layout settings that are not per-cell: merges (by row/column id), freeze panes, tab colour. */
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /** Incremented on every successful grid save; used for optimistic concurrency. */
    revision: integer('revision').notNull().default(0),
    /**
     * Set for an EXTRA worksheet: one the Admin added to a single vendor's workbook (for example a sheet the vendor sent back). It is
     * stored like a master worksheet but belongs to that vendor workbook only: it is never listed in the master, never synchronised
     * to other vendors, never compared, and gets no Admin / vendor comment columns. NULL for every ordinary master worksheet.
     */
    extraForVendorWorkbookId: uuid('extra_for_vendor_workbook_id'),
    introducedVersion: integer('introduced_version').notNull(),
    archivedVersion: integer('archived_version'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    unique('master_sheets_id_workbook_uq').on(t.id, t.masterWorkbookId),
    uniqueIndex('master_sheets_active_name_uq')
      .on(t.masterWorkbookId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    index('master_sheets_workbook_pos_idx').on(t.masterWorkbookId, t.position),
    index('master_sheets_extra_idx').on(t.extraForVendorWorkbookId).where(sql`${t.extraForVendorWorkbookId} is not null`),
    check('master_sheets_archive_chk', sql`(${t.archivedAt} is null) = (${t.archivedVersion} is null)`),
  ],
);

export const masterColumns = pgTable(
  'master_columns',
  {
    id: pk(),
    sheetId: uuid('sheet_id')
      .notNull()
      .references(() => masterSheets.id, { onDelete: 'restrict' }),
    header: text('header').notNull(),
    position: integer('position').notNull(),
    dataType: columnDataType('data_type').notNull().default('TEXT'),
    /** MASTER columns are admin content (read-only for vendors); VENDOR columns take responses. */
    owner: columnOwner('owner').notNull().default('MASTER'),
    isRequired: boolean('is_required').notNull().default(false),
    width: integer('width').notNull().default(160),
    /** When false, vendors never see this column (hidden also blocks API reads/writes). */
    visibleToVendors: boolean('visible_to_vendors').notNull().default(true),
    /** Validation / dropdown options, e.g. { "choices": ["Yes", "No"] }. */
    options: jsonb('options').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    introducedVersion: integer('introduced_version').notNull(),
    archivedVersion: integer('archived_version'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    unique('master_columns_id_sheet_uq').on(t.id, t.sheetId),
    index('master_columns_sheet_pos_idx').on(t.sheetId, t.position),
    check('master_columns_width_chk', sql`${t.width} between 24 and 2000`),
    check('master_columns_archive_chk', sql`(${t.archivedAt} is null) = (${t.archivedVersion} is null)`),
  ],
);

export const masterRows = pgTable(
  'master_rows',
  {
    id: pk(),
    sheetId: uuid('sheet_id')
      .notNull()
      .references(() => masterSheets.id, { onDelete: 'restrict' }),
    position: integer('position').notNull(),
    height: integer('height'),
    /** null = inherit from the column owner; true/false overrides it for the whole row. */
    vendorEditable: boolean('vendor_editable'),
    isRequired: boolean('is_required').notNull().default(false),
    allowVendorDelete: boolean('allow_vendor_delete').notNull().default(false),
    /** A locked row can never be edited by a vendor, regardless of cell/column settings. */
    isLocked: boolean('is_locked').notNull().default(false),
    introducedVersion: integer('introduced_version').notNull(),
    archivedVersion: integer('archived_version'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    unique('master_rows_id_sheet_uq').on(t.id, t.sheetId),
    index('master_rows_sheet_pos_idx').on(t.sheetId, t.position),
    check('master_rows_height_chk', sql`${t.height} is null or ${t.height} between 10 and 1000`),
    check('master_rows_archive_chk', sql`(${t.archivedAt} is null) = (${t.archivedVersion} is null)`),
  ],
);

/**
 * Master cell content. Composite foreign keys guarantee the row and the column belong
 * to the SAME sheet as the cell, so cross-sheet corruption is impossible at DB level.
 */
export const masterCells = pgTable(
  'master_cells',
  {
    id: pk(),
    sheetId: uuid('sheet_id').notNull(),
    rowId: uuid('row_id').notNull(),
    columnId: uuid('column_id').notNull(),
    value: cellValue('value'),
    formula: text('formula'),
    style: jsonb('style').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /** Per-cell overrides: vendorEditable, required, defaultValue, validation, visible. */
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /** Incremented on every write; used for optimistic concurrency. */
    version: integer('version').notNull().default(1),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: 'master_cells_row_fk',
      columns: [t.rowId, t.sheetId],
      foreignColumns: [masterRows.id, masterRows.sheetId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'master_cells_column_fk',
      columns: [t.columnId, t.sheetId],
      foreignColumns: [masterColumns.id, masterColumns.sheetId],
    }).onDelete('restrict'),
    uniqueIndex('master_cells_row_col_uq').on(t.rowId, t.columnId),
    index('master_cells_sheet_idx').on(t.sheetId),
    index('master_cells_column_idx').on(t.columnId),
  ],
);
