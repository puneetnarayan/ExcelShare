import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { DeliverSharedSheetsResult } from '../../shared/schemas/master-workbook.js';
import { uniqueSheetName } from '../../shared/sheet-names.js';
import type { Database } from '../db/client.js';
import { masterSheets, vendorAssignments, vendorSheets, vendorWorkbooks, vendors } from '../db/schema/index.js';
import { validationFailed } from '../http/errors.js';
import { recordActivity } from './audit.js';
import type { AuditMeta } from './admin.js';
import { asDb, createSheet, lockWorkbook } from './master-workbooks.js';
import { copyAddedColumns, ensureReviewColumn } from './review-columns.js';
import { reviewVendorWorkbook } from './vendor-review.js';

/*
 * Flow: an Excel file dropped on a PACKAGE. Its ticked worksheets become ordinary worksheets of the master, shared by every vendor of
 * the package. Two steps, so that no vendor ever sees a half-filled worksheet:
 *   1. createSharedSheet: an empty master worksheet with a free name; the browser fills it with the ordinary save and picture upload.
 *   2. deliverSharedSheets: the same Admin / vendor comment columns as the other worksheets, then every allotted vendor gets them.
 * Vendors allotted later get them like every other master worksheet.
 */

export async function createSharedSheet(db: Database, masterWorkbookId: string, input: { name: string }, actor: SessionUser, meta: AuditMeta): Promise<{ sheetId: string; name: string }> {
  // Extra worksheets of single vendors, and worksheets renamed for one vendor, count as taken too.
  const own = await db.select({ name: masterSheets.name }).from(masterSheets).where(and(eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt)));
  const renamed = await db.select({ name: vendorSheets.name }).from(vendorSheets).where(and(eq(vendorSheets.masterWorkbookId, masterWorkbookId), isNull(vendorSheets.archivedAt)));
  const name = uniqueSheetName(input.name, [...own.map((o) => o.name), ...renamed.flatMap((r) => (r.name ? [r.name] : []))]);
  const made = await createSheet(db, masterWorkbookId, { name }, actor, meta);
  return { sheetId: made.sheetId, name };
}

/** Gives the (filled) worksheets to every vendor the package is allotted to, and reopens the workbooks that were submitted or approved. */
export async function deliverSharedSheets(db: Database, masterWorkbookId: string, sheetIds: string[], actor: SessionUser, meta: AuditMeta): Promise<DeliverSharedSheetsResult> {
  const ids = [...new Set(sheetIds)];
  const { files, names } = await db.transaction(async (tx) => {
    await lockWorkbook(asDb(tx), masterWorkbookId);
    const sheets = await tx
      .select({ id: masterSheets.id, name: masterSheets.name })
      .from(masterSheets)
      .where(and(inArray(masterSheets.id, ids), eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt), isNull(masterSheets.extraForVendorWorkbookId)))
      .orderBy(asc(masterSheets.position));
    if (sheets.length !== ids.length) throw validationFailed([{ path: 'sheetIds', message: 'Each worksheet must be an active worksheet of this master workbook' }]);
    await copyAddedColumns(asDb(tx), masterWorkbookId, ids, actor, meta);
    const files = await tx
      .select({ id: vendorWorkbooks.id, code: vendorWorkbooks.code, status: vendorWorkbooks.status, frozenAt: vendorAssignments.frozenAt, vendorId: vendorWorkbooks.vendorId, vendor: vendors.name })
      .from(vendorWorkbooks)
      .innerJoin(vendorAssignments, eq(vendorAssignments.id, vendorWorkbooks.assignmentId))
      .innerJoin(vendors, eq(vendors.id, vendorWorkbooks.vendorId))
      .where(and(eq(vendorWorkbooks.masterWorkbookId, masterWorkbookId), eq(vendorAssignments.status, 'ACTIVE')))
      .orderBy(asc(vendorWorkbooks.code));
    for (const f of files) {
      const have = new Set((await tx.select({ id: vendorSheets.masterSheetId }).from(vendorSheets).where(and(eq(vendorSheets.vendorWorkbookId, f.id), inArray(vendorSheets.masterSheetId, ids)))).map((r) => r.id));
      const missing = sheets.filter((s) => !have.has(s.id));
      if (!missing.length) continue;
      await tx.insert(vendorSheets).values(missing.map((s) => ({ vendorWorkbookId: f.id, masterWorkbookId, masterSheetId: s.id })));
      await tx.update(vendorWorkbooks).set({ updatedAt: new Date() }).where(eq(vendorWorkbooks.id, f.id));
      await recordActivity(tx, { actorUserId: actor.id, actorRole: actor.role, action: 'vendor_sheet.shared_added', entityType: 'vendor_workbook', entityId: f.id, vendorId: f.vendorId, masterWorkbookId, vendorWorkbookId: f.id, metadata: { workbookCode: f.code, sheets: missing.map((s) => s.name) }, ...meta });
    }
    return { files, names: sheets.map((s) => s.name) };
  });

  // Every vendor can comment on the new worksheets, also when the other worksheets have no comment column (any more).
  for (const f of files) await ensureReviewColumn(db, actor, masterWorkbookId, meta, 'vendor', 'missing', f.vendorId, ids);

  const reopened: string[] = [];
  const notReopened: string[] = [];
  for (const f of files) {
    if (f.status !== 'SUBMITTED' && f.status !== 'ACCEPTED') continue;
    try {
      await reviewVendorWorkbook(db, actor, f.id, { action: 'reopen', comment: `New worksheet${names.length === 1 ? '' : 's'} added: ${names.join(', ')}`.slice(0, 2000) }, meta);
      reopened.push(f.vendor);
    } catch {
      notReopened.push(f.vendor); // reported to the Admin, who can reopen it with the button
    }
  }
  return { vendors: files.map((f) => f.vendor), reopened, notReopened, frozen: files.filter((f) => f.frozenAt).map((f) => f.vendor) };
}
