import { and, asc, eq, isNull } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { Database } from '../db/client.js';
import { masterColumns, masterSheets } from '../db/schema/index.js';
import type { AuditMeta } from './admin.js';
import { stampText } from '../../shared/stamp.js';
import { getSettings } from './settings.js';
import { fittedWidth } from './sheet-document.js';
import { asDb, audit, lockSheet, touchWorkbook, workingVersion } from './master-workbooks.js';
import { conflict, notFound } from '../http/errors.js';
import { masterWorkbooks } from '../db/schema/index.js';

export const reviewHeaderFor = (label: string): string => `${label} dt: {{date}}`;
export const DEFAULT_REVIEW_HEADER = reviewHeaderFor('JSW comments');
export const DEFAULT_VENDOR_HEADER = 'Vendor comment dt: {{date}}';

export type ReviewKind = 'admin' | 'vendor';
const flagOf = (kind: ReviewKind) => (kind === 'admin' ? 'adminReview' : 'vendorComment');
export const isVendorCommentColumn = (options: unknown): boolean => !!options && typeof options === 'object' && (options as { vendorComment?: unknown }).vendorComment === true;
export const isReviewColumn = (options: unknown): boolean => !!options && typeof options === 'object' && (options as { adminReview?: unknown }).adminReview === true;

/**
 * Adds the Admin's review column to every worksheet of a master that does not have one yet. It is a normal read-only column for
 * vendors (they can see what the Admin writes); the Admin's text per vendor lives in that vendor's own responses, so it shows up
 * in that vendor's file only. Worksheet revisions are bumped so a stale master editor cannot archive the new column by saving.
 */
export async function addReviewColumn(db: Database, admin: SessionUser, masterWorkbookId: string, header: string | undefined, meta: AuditMeta, kind: ReviewKind = 'admin'): Promise<{ added: number }> {
  const settings = await getSettings(db);
  const typed = (header ?? '').trim() || (kind === 'admin' ? reviewHeaderFor(settings.adminLabel) : DEFAULT_VENDOR_HEADER);
  // Admin column: {{date}} becomes today's date now. Vendor column: it stays and each vendor sees their own submission date.
  const name = kind === 'admin' ? typed.replace(/\{\{\s*date\s*\}\}/gi, stampText(new Date(), settings)) : typed;
  const has = kind === 'admin' ? isReviewColumn : isVendorCommentColumn;
  return db.transaction(async (tx) => {
    const [wb] = await tx.select({ id: masterWorkbooks.id }).from(masterWorkbooks).where(eq(masterWorkbooks.id, masterWorkbookId)).limit(1);
    if (!wb) throw notFound('Workbook not found');
    const sheets = await tx.select().from(masterSheets).where(and(eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt))).orderBy(asc(masterSheets.position));
    if (!sheets.length) throw conflict('This workbook has no worksheets.');
    let added = 0;
    for (const sh of sheets) {
      const { wb: locked, sheet } = await lockSheet(asDb(tx), sh.id);
      const cols = await tx.select().from(masterColumns).where(and(eq(masterColumns.sheetId, sh.id), isNull(masterColumns.archivedAt)));
      if (cols.some((c) => has(c.options))) continue;
      const position = cols.reduce((m, c) => Math.max(m, c.position), -1) + 1;
      const [col] = await tx
        .insert(masterColumns)
        .values({ sheetId: sh.id, header: name, position, dataType: 'TEXT', owner: kind === 'admin' ? 'MASTER' : 'VENDOR', isRequired: false, width: fittedWidth(name), visibleToVendors: true, options: { [flagOf(kind)]: true }, introducedVersion: workingVersion(locked) })
        .returning({ id: masterColumns.id });
      await tx.update(masterSheets).set({ revision: sheet.revision + 1, updatedAt: new Date() }).where(eq(masterSheets.id, sh.id));
      await audit(asDb(tx), admin, meta, { action: kind === 'admin' ? 'master_column.review_added' : 'master_column.vendor_comment_added', entityType: 'master_column', entityId: col!.id, masterWorkbookId, metadata: { sheetId: sh.id, header: name } });
      added++;
    }
    if (added) await touchWorkbook(asDb(tx), masterWorkbookId);
    return { added };
  });
}

/** Which of the two added columns exist, and which one "Undo" would remove (the one added last). */
export async function reviewColumnState(db: Database, masterWorkbookId: string): Promise<{ admin: boolean; vendor: boolean; undo: ReviewKind | null }> {
  const rows = await db
    .select({ options: masterColumns.options, createdAt: masterColumns.createdAt, sheetId: masterColumns.sheetId })
    .from(masterColumns)
    .innerJoin(masterSheets, eq(masterSheets.id, masterColumns.sheetId))
    .where(and(eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt), isNull(masterColumns.archivedAt)));
  const admin = rows.filter((r) => isReviewColumn(r.options));
  const vendor = rows.filter((r) => isVendorCommentColumn(r.options));
  const last = (l: typeof rows) => l.reduce((m, r) => Math.max(m, r.createdAt.getTime()), 0);
  const undo = !admin.length && !vendor.length ? null : last(vendor) >= last(admin) && vendor.length ? 'vendor' : admin.length ? 'admin' : 'vendor';
  return { admin: admin.length > 0, vendor: vendor.length > 0, undo };
}

/** Undo: removes the column that was added last (Admin or vendor comment column) from every worksheet. It is archived, so history is kept. */
export async function undoReviewColumn(db: Database, admin: SessionUser, masterWorkbookId: string, meta: AuditMeta): Promise<{ removed: number; kind: ReviewKind | null }> {
  const state = await reviewColumnState(db, masterWorkbookId);
  if (!state.undo) return { removed: 0, kind: null };
  const kind = state.undo;
  const has = kind === 'admin' ? isReviewColumn : isVendorCommentColumn;
  return db.transaction(async (tx) => {
    const sheets = await tx.select().from(masterSheets).where(and(eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt)));
    let removed = 0;
    for (const sh of sheets) {
      const { wb: locked, sheet } = await lockSheet(asDb(tx), sh.id);
      const cols = (await tx.select().from(masterColumns).where(and(eq(masterColumns.sheetId, sh.id), isNull(masterColumns.archivedAt)))).filter((c) => has(c.options));
      for (const c of cols) {
        await tx.update(masterColumns).set({ archivedAt: new Date(), archivedVersion: workingVersion(locked), updatedAt: new Date() }).where(eq(masterColumns.id, c.id));
        await audit(asDb(tx), admin, meta, { action: 'master_column.review_undone', entityType: 'master_column', entityId: c.id, masterWorkbookId, metadata: { sheetId: sh.id, header: c.header, kind } });
        removed++;
      }
      if (cols.length) await tx.update(masterSheets).set({ revision: sheet.revision + 1, updatedAt: new Date() }).where(eq(masterSheets.id, sh.id));
    }
    if (removed) await touchWorkbook(asDb(tx), masterWorkbookId);
    return { removed, kind };
  });
}
