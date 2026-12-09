import { and, asc, eq, isNull } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { Database } from '../db/client.js';
import { masterColumns, masterSheets, vendorResponses } from '../db/schema/index.js';
import type { AuditMeta } from './admin.js';
import { splitHeaderDate, stampText } from '../../shared/stamp.js';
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
 * Adds an Admin (or vendor comment) column to every worksheet of a master. Any number can be added: each call adds one more, after the
 * last column. It is a normal read-only column for vendors (they can see what the Admin writes); the Admin's text per vendor lives in
 * that vendor's own responses, so it shows up in that vendor's file only. With `mode: 'copy'` (Admin columns only) the new column
 * starts as a copy of the Admin column added just before it: same title, and the same text in every vendor's file.
 * Worksheet revisions are bumped so a stale master editor cannot archive the new column by saving.
 */
export async function addReviewColumn(db: Database, admin: SessionUser, masterWorkbookId: string, header: string | undefined, meta: AuditMeta, kind: ReviewKind = 'admin', mode: 'new' | 'copy' = 'new'): Promise<{ added: number }> {
  return addColumns(db, admin, masterWorkbookId, header, meta, kind, mode, false);
}

/** Adds the column only when the workbook has none of that kind yet (used by the automatic "on submit" / "on send back" steps). */
export async function ensureReviewColumn(db: Database, actor: SessionUser, masterWorkbookId: string, meta: AuditMeta, kind: ReviewKind): Promise<{ added: number }> {
  return addColumns(db, actor, masterWorkbookId, undefined, meta, kind, 'new', true);
}

async function addColumns(db: Database, admin: SessionUser, masterWorkbookId: string, header: string | undefined, meta: AuditMeta, kind: ReviewKind, mode: 'new' | 'copy', onlyIfMissing: boolean): Promise<{ added: number }> {
  const settings = await getSettings(db);
  const has = kind === 'admin' ? isReviewColumn : isVendorCommentColumn;
  const stamp = () => stampText(new Date(), { seconds: settings.showSeconds, dateOnly: settings.dateOnly });
  return db.transaction(async (tx) => {
    const [wb] = await tx.select({ id: masterWorkbooks.id }).from(masterWorkbooks).where(eq(masterWorkbooks.id, masterWorkbookId)).limit(1);
    if (!wb) throw notFound('Workbook not found');
    const sheets = await tx.select().from(masterSheets).where(and(eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt))).orderBy(asc(masterSheets.position));
    if (!sheets.length) throw conflict('This workbook has no worksheets.');
    let added = 0;
    for (const sh of sheets) {
      const { wb: locked, sheet } = await lockSheet(asDb(tx), sh.id);
      const cols = await tx.select().from(masterColumns).where(and(eq(masterColumns.sheetId, sh.id), isNull(masterColumns.archivedAt)));
      const mine = cols.filter((c) => has(c.options)).sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime() || x.position - y.position);
      if (onlyIfMissing && mine.length) continue;
      const prev = mine[mine.length - 1];
      const copying = mode === 'copy' && kind === 'admin' && !!prev;
      const typed = (header ?? '').trim() || (copying ? `${splitHeaderDate(prev!.header).title} dt: {{date}}` : kind === 'admin' ? reviewHeaderFor(settings.adminLabel) : DEFAULT_VENDOR_HEADER);
      // Admin column: {{date}} becomes today's date now. Vendor column: it stays and each vendor sees their own submission date.
      const name = kind === 'admin' ? typed.replace(/\{\{\s*date\s*\}\}/gi, stamp()) : typed;
      const position = cols.reduce((m, c) => Math.max(m, c.position), -1) + 1;
      const [col] = await tx
        .insert(masterColumns)
        .values({ sheetId: sh.id, header: name, position, dataType: 'TEXT', owner: kind === 'admin' ? 'MASTER' : 'VENDOR', isRequired: false, width: fittedWidth(name), visibleToVendors: true, options: { [flagOf(kind)]: true }, introducedVersion: workingVersion(locked) })
        .returning({ id: masterColumns.id });
      if (copying) {
        const old = await tx.select().from(vendorResponses).where(and(eq(vendorResponses.masterSheetId, sh.id), eq(vendorResponses.masterColumnId, prev!.id)));
        if (old.length) {
          await tx.insert(vendorResponses).values(old.map((r) => ({ vendorSheetId: r.vendorSheetId, masterSheetId: r.masterSheetId, masterRowId: r.masterRowId, masterColumnId: col!.id, value: r.value, formula: r.formula, version: 1, updatedBy: r.updatedBy })));
        }
      }
      await tx.update(masterSheets).set({ revision: sheet.revision + 1, updatedAt: new Date() }).where(eq(masterSheets.id, sh.id));
      await audit(asDb(tx), admin, meta, { action: kind === 'admin' ? 'master_column.review_added' : 'master_column.vendor_comment_added', entityType: 'master_column', entityId: col!.id, masterWorkbookId, metadata: { sheetId: sh.id, header: name, ...(copying ? { copiedFrom: prev!.id } : {}), ...(onlyIfMissing ? { automatic: true } : {}) } });
      added++;
    }
    if (added) await touchWorkbook(asDb(tx), masterWorkbookId);
    return { added };
  });
}

/** Which kinds of added column exist, and which one "Undo" would remove (the one added last). */
export async function reviewColumnState(db: Database, masterWorkbookId: string): Promise<{ admin: boolean; vendor: boolean; undo: ReviewKind | null }> {
  const rows = await db
    .select({ options: masterColumns.options, createdAt: masterColumns.createdAt, sheetId: masterColumns.sheetId })
    .from(masterColumns)
    .innerJoin(masterSheets, eq(masterSheets.id, masterColumns.sheetId))
    .where(and(eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt), isNull(masterColumns.archivedAt)));
  const added = rows.filter((r) => isReviewColumn(r.options) || isVendorCommentColumn(r.options));
  const newest = added.reduce<(typeof added)[number] | null>((m, r) => (!m || r.createdAt.getTime() >= m.createdAt.getTime() ? r : m), null);
  return {
    admin: rows.some((r) => isReviewColumn(r.options)),
    vendor: rows.some((r) => isVendorCommentColumn(r.options)),
    undo: newest ? (isVendorCommentColumn(newest.options) ? 'vendor' : 'admin') : null,
  };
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
      const all = (await tx.select().from(masterColumns).where(and(eq(masterColumns.sheetId, sh.id), isNull(masterColumns.archivedAt)))).filter((c) => has(c.options));
      // Only the newest column of that kind in this worksheet (any number can have been added).
      const newest = all.reduce<(typeof all)[number] | null>((m, c) => (!m || c.createdAt.getTime() >= m.createdAt.getTime() ? c : m), null);
      const cols = newest ? [newest] : [];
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
