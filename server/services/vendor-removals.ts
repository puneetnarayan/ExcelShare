import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { removeFromDocument, type RemovableDocument } from '../../shared/vendor-removals.js';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { Database } from '../db/client.js';
import { orUntilMigrated } from '../db/tolerant.js';
import { masterColumns, masterRows, vendorWorkbookRemovals, vendorWorkbooks } from '../db/schema/index.js';
import { notFound, validationFailed } from '../http/errors.js';
import { recordActivity } from './audit.js';
import type { AuditMeta } from './admin.js';

export const removeFromWorkbookSchema = z.object({
  columnIds: z.array(z.string().uuid()).max(500).default([]),
  rowIds: z.array(z.string().uuid()).max(5000).default([]),
});
export type RemoveFromWorkbookInput = z.infer<typeof removeFromWorkbookSchema>;

/** The columns and rows the Admin removed from one vendor's worksheet. Until migration 0016 is applied nothing is removed. */
export async function loadRemovals(db: Database, vendorWorkbookId: string, masterSheetId: string): Promise<{ columnIds: Set<string>; rowIds: Set<string> }> {
  const rows = await orUntilMigrated(
    () => db.select({ columnId: vendorWorkbookRemovals.columnId, rowId: vendorWorkbookRemovals.rowId }).from(vendorWorkbookRemovals).where(and(eq(vendorWorkbookRemovals.vendorWorkbookId, vendorWorkbookId), eq(vendorWorkbookRemovals.masterSheetId, masterSheetId))),
    async () => [] as { columnId: string | null; rowId: string | null }[],
  );
  return { columnIds: new Set(rows.flatMap((r) => (r.columnId ? [r.columnId] : []))), rowIds: new Set(rows.flatMap((r) => (r.rowId ? [r.rowId] : []))) };
}

/** The master worksheet as this vendor's workbook has it (removed columns and rows left out). */
export async function withoutRemovals<T extends RemovableDocument>(db: Database, vendorWorkbookId: string, masterSheetId: string, master: T): Promise<T> {
  const { columnIds, rowIds } = await loadRemovals(db, vendorWorkbookId, masterSheetId);
  return removeFromDocument(master, columnIds, rowIds);
}

/** Admin only: leaves the chosen columns / rows out of ONE vendor's workbook. The master and the other vendors keep them. */
export async function removeFromVendorWorkbook(db: Database, admin: SessionUser, vendorWorkbookId: string, masterSheetId: string, input: RemoveFromWorkbookInput, meta: AuditMeta) {
  if (!input.columnIds.length && !input.rowIds.length) throw validationFailed([{ path: 'columnIds', message: 'Nothing to remove' }]);
  const [wb] = await db.select({ id: vendorWorkbooks.id, masterWorkbookId: vendorWorkbooks.masterWorkbookId }).from(vendorWorkbooks).where(eq(vendorWorkbooks.id, vendorWorkbookId)).limit(1);
  if (!wb) throw notFound('Workbook not found');
  // Only ids of this worksheet count (anything else looks like "not found").
  const cols = input.columnIds.length ? await db.select({ id: masterColumns.id }).from(masterColumns).where(and(eq(masterColumns.sheetId, masterSheetId), inArray(masterColumns.id, input.columnIds))) : [];
  const rows = input.rowIds.length ? await db.select({ id: masterRows.id }).from(masterRows).where(and(eq(masterRows.sheetId, masterSheetId), inArray(masterRows.id, input.rowIds))) : [];
  if (cols.length !== input.columnIds.length || rows.length !== input.rowIds.length) throw notFound('Column or row not found in this worksheet');
  const values = [
    ...cols.map((c) => ({ vendorWorkbookId: wb.id, masterSheetId, columnId: c.id, rowId: null, removedBy: admin.id })),
    ...rows.map((r) => ({ vendorWorkbookId: wb.id, masterSheetId, columnId: null, rowId: r.id, removedBy: admin.id })),
  ];
  await db.insert(vendorWorkbookRemovals).values(values).onConflictDoNothing();
  await recordActivity(db, { actorUserId: admin.id, actorRole: admin.role, action: 'vendor_workbook.structure_removed', entityType: 'vendor_workbook', entityId: wb.id, masterWorkbookId: wb.masterWorkbookId, vendorWorkbookId: wb.id, metadata: { sheetId: masterSheetId, columns: cols.length, rows: rows.length }, ...meta });
  return { removedColumns: cols.length, removedRows: rows.length };
}
