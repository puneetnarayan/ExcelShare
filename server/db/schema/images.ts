import { bigserial, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, pk } from './columns.js';
import { users } from './identity.js';
import { masterColumns, masterRows, masterSheets } from './master.js';
import { vendorWorkbooks } from './vendor.js';

/**
 * Pictures that appear in worksheets (screenshots, scanned diagrams). The bytes are kept ONCE per distinct picture (by SHA-256) as base64
 * text, already shrunk by the browser. Never selected in bulk: only the picture route reads `data`.
 */
export const sheetImages = pgTable(
  'sheet_images',
  {
    id: pk(),
    sha256: text('sha256').notNull(),
    mime: text('mime').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    bytes: integer('bytes').notNull(),
    data: text('data').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('sheet_images_sha256_uq').on(t.sha256)],
);

/** Where a picture sits in a master worksheet. Vendor sheets read the pictures of the master sheet they were made from. */
export const masterSheetImages = pgTable(
  'master_sheet_images',
  {
    id: pk(),
    masterSheetId: uuid('master_sheet_id')
      .notNull()
      .references(() => masterSheets.id, { onDelete: 'cascade' }),
    imageId: uuid('image_id')
      .notNull()
      .references(() => sheetImages.id, { onDelete: 'restrict' }),
    /** The column / row the picture starts in (it follows them); empty when that cell lies beyond the used range. */
    columnId: uuid('column_id').references(() => masterColumns.id, { onDelete: 'cascade' }),
    rowId: uuid('row_id').references(() => masterRows.id, { onDelete: 'cascade' }),
    /** Position when the picture was placed; used when there is no column / row id. */
    columnIndex: integer('column_index').notNull(),
    rowIndex: integer('row_index').notNull(),
    colOffset: integer('col_offset').notNull().default(0),
    rowOffset: integer('row_offset').notNull().default(0),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('master_sheet_images_sheet_idx').on(t.masterSheetId), index('master_sheet_images_image_idx').on(t.imageId)],
);

/**
 * A column or row the Admin removed from ONE vendor's workbook only. The master worksheet and the other vendors keep it; the vendor's
 * document simply leaves it out (and nothing is deleted: removing the entry brings it back).
 */
export const vendorWorkbookRemovals = pgTable(
  'vendor_workbook_removals',
  {
    id: pk(),
    vendorWorkbookId: uuid('vendor_workbook_id')
      .notNull()
      .references(() => vendorWorkbooks.id, { onDelete: 'cascade' }),
    masterSheetId: uuid('master_sheet_id')
      .notNull()
      .references(() => masterSheets.id, { onDelete: 'cascade' }),
    columnId: uuid('column_id').references(() => masterColumns.id, { onDelete: 'cascade' }),
    rowId: uuid('row_id').references(() => masterRows.id, { onDelete: 'cascade' }),
    removedBy: uuid('removed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('vendor_workbook_removals_wb_idx').on(t.vendorWorkbookId, t.masterSheetId),
    uniqueIndex('vendor_workbook_removals_col_uq').on(t.vendorWorkbookId, t.columnId),
    uniqueIndex('vendor_workbook_removals_row_uq').on(t.vendorWorkbookId, t.rowId),
  ],
);

/**
 * A column or row the Admin added to ONE vendor's workbook only. The column / row itself is stored in master_columns / master_rows as an
 * archived one of version 0, so nothing that reads the master ever sees it; this entry connects it to the vendor's workbook and says
 * where it goes (directly after `after_id`). Its cells are ordinary answers of that vendor workbook.
 */
export const vendorWorkbookAdditions = pgTable(
  'vendor_workbook_additions',
  {
    id: pk(),
    /** The order in which they were added: the places are worked out by replaying them. */
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    vendorWorkbookId: uuid('vendor_workbook_id')
      .notNull()
      .references(() => vendorWorkbooks.id, { onDelete: 'cascade' }),
    masterSheetId: uuid('master_sheet_id')
      .notNull()
      .references(() => masterSheets.id, { onDelete: 'cascade' }),
    columnId: uuid('column_id').references(() => masterColumns.id, { onDelete: 'cascade' }),
    rowId: uuid('row_id').references(() => masterRows.id, { onDelete: 'cascade' }),
    /** The column / row it follows; empty = at the start. No foreign key: when that one disappears, `position` is used. */
    afterId: uuid('after_id'),
    position: integer('position').notNull(),
    addedBy: uuid('added_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('vendor_workbook_additions_wb_idx').on(t.vendorWorkbookId, t.masterSheetId),
    uniqueIndex('vendor_workbook_additions_col_uq').on(t.columnId),
    uniqueIndex('vendor_workbook_additions_row_uq').on(t.rowId),
  ],
);
