import { sql } from 'drizzle-orm';
import { index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { archivedAt, createdAt, pk, updatedAt } from './columns.js';
import { recordStatus } from './enums.js';
import { departments, users } from './identity.js';

export const procurementCategories = pgTable(
  'procurement_categories',
  {
    id: pk(),
    departmentId: uuid('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'restrict' }),
    /** e.g. PLC, CCTV, TRANSFORMERS - used in master workbook codes. */
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    status: recordStatus('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    uniqueIndex('procurement_categories_dept_code_uq').on(t.departmentId, sql`lower(${t.code})`),
    index('procurement_categories_dept_idx').on(t.departmentId),
  ],
);
