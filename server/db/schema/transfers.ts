import { index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, pk } from './columns.js';

/**
 * One row each time a worksheet document is served to a browser: how many bytes the JSON was. The "Network transfer" page adds these up
 * per workbook (an estimate of what the database sends to the app, not Neon's own meter). No foreign keys: the log outlives deletions
 * and a failure to write it never blocks opening a workbook.
 */
export const workbookTransfers = pgTable(
  'workbook_transfers',
  {
    id: pk(),
    /** 'master' (Admin's master workbook), 'vendor' (the vendor's own copy) or 'admin-vendor' (the Admin looking at a vendor's copy). */
    kind: text('kind').notNull(),
    masterWorkbookId: uuid('master_workbook_id'),
    vendorWorkbookId: uuid('vendor_workbook_id'),
    sheetId: uuid('sheet_id').notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('workbook_transfers_master_idx').on(t.masterWorkbookId, t.createdAt), index('workbook_transfers_vendor_idx').on(t.vendorWorkbookId, t.createdAt)],
);
