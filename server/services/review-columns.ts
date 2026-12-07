import { and, asc, eq, isNull } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { Database } from '../db/client.js';
import { masterColumns, masterSheets } from '../db/schema/index.js';
import type { AuditMeta } from './admin.js';
import { asDb, audit, lockSheet, touchWorkbook, workingVersion } from './master-workbooks.js';
import { conflict, notFound } from '../http/errors.js';
import { masterWorkbooks } from '../db/schema/index.js';

export const DEFAULT_REVIEW_HEADER = 'Admin review';
export const isReviewColumn = (options: unknown): boolean => !!options && typeof options === 'object' && (options as { adminReview?: unknown }).adminReview === true;

/**
 * Adds the Admin's review column to every worksheet of a master that does not have one yet. It is a normal read-only column for
 * vendors (they can see what the Admin writes); the Admin's text per vendor lives in that vendor's own responses, so it shows up
 * in that vendor's file only. Worksheet revisions are bumped so a stale master editor cannot archive the new column by saving.
 */
export async function addReviewColumn(db: Database, admin: SessionUser, masterWorkbookId: string, header: string | undefined, meta: AuditMeta): Promise<{ added: number }> {
  const name = (header ?? '').trim() || DEFAULT_REVIEW_HEADER;
  return db.transaction(async (tx) => {
    const [wb] = await tx.select({ id: masterWorkbooks.id }).from(masterWorkbooks).where(eq(masterWorkbooks.id, masterWorkbookId)).limit(1);
    if (!wb) throw notFound('Workbook not found');
    const sheets = await tx.select().from(masterSheets).where(and(eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt))).orderBy(asc(masterSheets.position));
    if (!sheets.length) throw conflict('This workbook has no worksheets.');
    let added = 0;
    for (const sh of sheets) {
      const { wb: locked, sheet } = await lockSheet(asDb(tx), sh.id);
      const cols = await tx.select().from(masterColumns).where(and(eq(masterColumns.sheetId, sh.id), isNull(masterColumns.archivedAt)));
      if (cols.some((c) => isReviewColumn(c.options))) continue;
      const position = cols.reduce((m, c) => Math.max(m, c.position), -1) + 1;
      const [col] = await tx
        .insert(masterColumns)
        .values({ sheetId: sh.id, header: name, position, dataType: 'TEXT', owner: 'MASTER', isRequired: false, width: 220, visibleToVendors: true, options: { adminReview: true }, introducedVersion: workingVersion(locked) })
        .returning({ id: masterColumns.id });
      await tx.update(masterSheets).set({ revision: sheet.revision + 1, updatedAt: new Date() }).where(eq(masterSheets.id, sh.id));
      await audit(asDb(tx), admin, meta, { action: 'master_column.review_added', entityType: 'master_column', entityId: col!.id, masterWorkbookId, metadata: { sheetId: sh.id, header: name } });
      added++;
    }
    if (added) await touchWorkbook(asDb(tx), masterWorkbookId);
    return { added };
  });
}
