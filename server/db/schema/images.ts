import { index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, pk } from './columns.js';
import { masterColumns, masterRows, masterSheets } from './master.js';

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
