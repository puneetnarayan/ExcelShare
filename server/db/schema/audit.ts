import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { cellValue, createdAt, pk } from './columns.js';
import { changeScope, changeSource, userRole } from './enums.js';
import { users, vendors } from './identity.js';
import { masterColumns, masterRows, masterSheets, masterWorkbooks } from './master.js';
import { vendorWorkbooks } from './vendor.js';
import { syncJobs } from './workflow.js';

/**
 * Append-only audit trail of application events (login, create vendor, publish, ...).
 * A database trigger (see migration 0001) rejects UPDATE and DELETE.
 */
export const activityLogs = pgTable(
  'activity_logs',
  {
    id: pk(),
    /** NULL for system actions or failed logins for unknown accounts. */
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'restrict' }),
    actorRole: userRole('actor_role'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id'),
    vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'restrict' }),
    masterWorkbookId: uuid('master_workbook_id').references(() => masterWorkbooks.id, { onDelete: 'restrict' }),
    vendorWorkbookId: uuid('vendor_workbook_id').references(() => vendorWorkbooks.id, { onDelete: 'restrict' }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    requestId: text('request_id'),
    createdAt: createdAt(),
  },
  (t) => [
    index('activity_logs_entity_idx').on(t.entityType, t.entityId, t.createdAt),
    index('activity_logs_actor_idx').on(t.actorUserId, t.createdAt),
    index('activity_logs_vendor_idx').on(t.vendorId, t.createdAt),
    index('activity_logs_created_idx').on(t.createdAt),
  ],
);

/**
 * Append-only, cell-level change tracking for both master content (scope MASTER) and
 * vendor responses (scope VENDOR). A database trigger rejects UPDATE and DELETE.
 */
export const cellChangeHistory = pgTable(
  'cell_change_history',
  {
    id: pk(),
    scope: changeScope('scope').notNull(),
    masterWorkbookId: uuid('master_workbook_id')
      .notNull()
      .references(() => masterWorkbooks.id, { onDelete: 'restrict' }),
    vendorWorkbookId: uuid('vendor_workbook_id').references(() => vendorWorkbooks.id, { onDelete: 'restrict' }),
    sheetId: uuid('sheet_id').notNull(),
    rowId: uuid('row_id').notNull(),
    columnId: uuid('column_id').notNull(),
    oldValue: cellValue('old_value'),
    newValue: cellValue('new_value'),
    oldFormula: text('old_formula'),
    newFormula: text('new_formula'),
    /** Cell version after this change. */
    cellVersion: integer('cell_version'),
    source: changeSource('source').notNull().default('UI'),
    changedBy: uuid('changed_by').references(() => users.id, { onDelete: 'restrict' }),
    changedByRole: userRole('changed_by_role'),
    syncJobId: uuid('sync_job_id').references(() => syncJobs.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: 'cell_change_history_sheet_fk',
      columns: [t.sheetId],
      foreignColumns: [masterSheets.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'cell_change_history_row_fk',
      columns: [t.rowId, t.sheetId],
      foreignColumns: [masterRows.id, masterRows.sheetId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'cell_change_history_column_fk',
      columns: [t.columnId, t.sheetId],
      foreignColumns: [masterColumns.id, masterColumns.sheetId],
    }).onDelete('restrict'),
    index('cell_change_history_vendor_cell_idx').on(t.vendorWorkbookId, t.rowId, t.columnId, t.createdAt),
    index('cell_change_history_master_idx').on(t.masterWorkbookId, t.createdAt),
    index('cell_change_history_user_idx').on(t.changedBy, t.createdAt),
    check('cell_change_history_scope_chk', sql`(${t.scope} = 'VENDOR') = (${t.vendorWorkbookId} is not null)`),
  ],
);
