import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { archivedAt, cellValue, createdAt, pk, updatedAt } from './columns.js';
import { assignmentStatus, vendorWorkbookStatus } from './enums.js';
import { users, vendors } from './identity.js';
import { masterColumns, masterRows, masterSheets, masterWorkbooks } from './master.js';

/** Assigns a vendor to a master workbook (one assignment per vendor per master). */
export const vendorAssignments = pgTable(
  'vendor_assignments',
  {
    id: pk(),
    masterWorkbookId: uuid('master_workbook_id')
      .notNull()
      .references(() => masterWorkbooks.id, { onDelete: 'restrict' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    status: assignmentStatus('status').notNull().default('ACTIVE'),
    dueAt: timestamp('due_at', { withTimezone: true }),
    notes: text('notes'),
    /** Cc addresses for e-mails about this vendor's workbook of this package (To = the vendor's contact e-mail). */
    ccEmails: text('cc_emails').array().notNull().default(sql`'{}'::text[]`),
    /** Colour (hex) of the cells this vendor changes; chosen by the Admin at allotment. NULL = default light magenta. */
    changeColour: text('change_colour'),
    assignedBy: uuid('assigned_by').references(() => users.id, { onDelete: 'restrict' }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
    /** Admin froze this allotment: the vendor still sees the workbook but can no longer edit or submit it. NULL = not frozen. */
    frozenAt: timestamp('frozen_at', { withTimezone: true }),
    frozenBy: uuid('frozen_by').references(() => users.id, { onDelete: 'restrict' }),
    revokedBy: uuid('revoked_by').references(() => users.id, { onDelete: 'restrict' }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('vendor_assignments_master_vendor_uq').on(t.masterWorkbookId, t.vendorId),
    unique('vendor_assignments_id_master_vendor_uq').on(t.id, t.masterWorkbookId, t.vendorId),
    index('vendor_assignments_vendor_idx').on(t.vendorId),
  ],
);

/** A vendor's independent workbook derived from a master (e.g. BHQ_PLC_ABB). */
export const vendorWorkbooks = pgTable(
  'vendor_workbooks',
  {
    id: pk(),
    assignmentId: uuid('assignment_id').notNull(),
    masterWorkbookId: uuid('master_workbook_id').notNull(),
    vendorId: uuid('vendor_id').notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    status: vendorWorkbookStatus('status').notNull().default('NOT_STARTED'),
    /** Master schema version this workbook has been synchronised to. */
    syncedVersion: integer('synced_version').notNull().default(0),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: 'vendor_workbooks_assignment_fk',
      columns: [t.assignmentId, t.masterWorkbookId, t.vendorId],
      foreignColumns: [
        vendorAssignments.id,
        vendorAssignments.masterWorkbookId,
        vendorAssignments.vendorId,
      ],
    }).onDelete('restrict'),
    unique('vendor_workbooks_assignment_uq').on(t.assignmentId),
    unique('vendor_workbooks_id_master_uq').on(t.id, t.masterWorkbookId),
    uniqueIndex('vendor_workbooks_code_lower_uq').on(sql`lower(${t.code})`),
    index('vendor_workbooks_vendor_idx').on(t.vendorId),
    index('vendor_workbooks_master_idx').on(t.masterWorkbookId),
    check('vendor_workbooks_synced_chk', sql`${t.syncedVersion} >= 0`),
  ],
);

/**
 * Who may open a vendor workbook. A vendor user sees ONLY the workbooks listed here for their own user id
 * (the Admin allots workbooks to individual e-mails, not to the vendor as a whole).
 */
export const vendorWorkbookUsers = pgTable(
  'vendor_workbook_users',
  {
    id: pk(),
    vendorWorkbookId: uuid('vendor_workbook_id')
      .notNull()
      .references(() => vendorWorkbooks.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    assignedBy: uuid('assigned_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [unique('vendor_workbook_users_uq').on(t.vendorWorkbookId, t.userId), index('vendor_workbook_users_user_idx').on(t.userId)],
);

export const vendorSheets = pgTable(
  'vendor_sheets',
  {
    id: pk(),
    vendorWorkbookId: uuid('vendor_workbook_id').notNull(),
    masterWorkbookId: uuid('master_workbook_id').notNull(),
    masterSheetId: uuid('master_sheet_id').notNull(),
    /** The worksheet's name in THIS vendor's workbook, when the Admin renamed it there; empty = the master's name. */
    name: text('name'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    /** Set when the worksheet was deleted from this vendor's workbook; responses are kept. */
    archivedAt: archivedAt(),
  },
  (t) => [
    foreignKey({
      name: 'vendor_sheets_workbook_fk',
      columns: [t.vendorWorkbookId, t.masterWorkbookId],
      foreignColumns: [vendorWorkbooks.id, vendorWorkbooks.masterWorkbookId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'vendor_sheets_master_sheet_fk',
      columns: [t.masterSheetId, t.masterWorkbookId],
      foreignColumns: [masterSheets.id, masterSheets.masterWorkbookId],
    }).onDelete('restrict'),
    unique('vendor_sheets_workbook_sheet_uq').on(t.vendorWorkbookId, t.masterSheetId),
    unique('vendor_sheets_id_master_sheet_uq').on(t.id, t.masterSheetId),
  ],
);

/**
 * Vendor-entered data, stored SEPARATELY from master_cells and keyed by the stable
 * master row/column UUIDs. Master synchronisation only ever touches master_* tables
 * and creates vendor_sheets; it has no write path into this table's values.
 */
export const vendorResponses = pgTable(
  'vendor_responses',
  {
    id: pk(),
    vendorSheetId: uuid('vendor_sheet_id').notNull(),
    masterSheetId: uuid('master_sheet_id').notNull(),
    masterRowId: uuid('master_row_id').notNull(),
    masterColumnId: uuid('master_column_id').notNull(),
    value: cellValue('value'),
    formula: text('formula'),
    version: integer('version').notNull().default(1),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: 'vendor_responses_sheet_fk',
      columns: [t.vendorSheetId, t.masterSheetId],
      foreignColumns: [vendorSheets.id, vendorSheets.masterSheetId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'vendor_responses_row_fk',
      columns: [t.masterRowId, t.masterSheetId],
      foreignColumns: [masterRows.id, masterRows.sheetId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'vendor_responses_column_fk',
      columns: [t.masterColumnId, t.masterSheetId],
      foreignColumns: [masterColumns.id, masterColumns.sheetId],
    }).onDelete('restrict'),
    uniqueIndex('vendor_responses_cell_uq').on(t.vendorSheetId, t.masterRowId, t.masterColumnId),
    // Supports the consolidated comparison: same master cell across all vendors.
    index('vendor_responses_compare_idx').on(t.masterRowId, t.masterColumnId),
  ],
);

/**
 * Optional password the Admin sets for the Excel file of one vendor workbook (sheet protection). It is kept readable on purpose:
 * the Admin must be able to look it up and pass it on. Only Admin routes ever return it; vendors receive a salted hash only.
 * A separate table (not a column) so that no `select()` of a vendor workbook can carry it by accident.
 */
export const vendorWorkbookExcelPasswords = pgTable('vendor_workbook_excel_passwords', {
  vendorWorkbookId: uuid('vendor_workbook_id')
    .primaryKey()
    .references(() => vendorWorkbooks.id, { onDelete: 'cascade' }),
  password: text('password').notNull(),
  setBy: uuid('set_by').references(() => users.id, { onDelete: 'restrict' }),
  updatedAt: updatedAt(),
});
