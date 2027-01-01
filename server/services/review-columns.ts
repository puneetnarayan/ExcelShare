import { and, asc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { Database } from '../db/client.js';
import { masterCells, masterColumns, masterSheets, vendorResponses, vendors } from '../db/schema/index.js';
import type { AuditMeta } from './admin.js';
import { splitHeaderDate } from '../../shared/stamp.js';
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
/** The vendors an added column belongs to (null = every vendor). The older single-vendor form is read too. */
export const forVendorsOf = (options: unknown): string[] | null => {
  const o = options && typeof options === 'object' ? (options as { forVendors?: unknown; forVendor?: unknown }) : {};
  if (Array.isArray(o.forVendors)) return o.forVendors.filter((x): x is string => typeof x === 'string');
  return typeof o.forVendor === 'string' ? [o.forVendor] : null;
};
export const isReviewColumn = (options: unknown): boolean => !!options && typeof options === 'object' && (options as { adminReview?: unknown }).adminReview === true;

/**
 * Adds an Admin (or vendor comment) column to every worksheet of a master. Any number can be added: each call adds one more, after the
 * last column. It is a normal read-only column for vendors (they can see what the Admin writes); the Admin's text per vendor lives in
 * that vendor's own responses, so it shows up in that vendor's file only. With `mode: 'copy'` (Admin columns only) the new column
 * starts as a copy of the Admin column added just before it: same title, and the same text in every vendor's file.
 * Worksheet revisions are bumped so a stale master editor cannot archive the new column by saving.
 */
export async function addReviewColumn(db: Database, admin: SessionUser, masterWorkbookId: string, header: string | undefined, meta: AuditMeta, kind: ReviewKind = 'admin', mode: 'new' | 'copy' = 'new', vendorIds?: string[]): Promise<{ added: number }> {
  return addColumns(db, admin, masterWorkbookId, header, meta, kind, mode, false, vendorIds);
}

/** Adds the column only when the workbook has none of that kind yet (used by the automatic "on submit" / "on send back" steps). */
export async function ensureReviewColumn(db: Database, actor: SessionUser, masterWorkbookId: string, meta: AuditMeta, kind: ReviewKind, rule: 'missing' | 'after-other' = 'missing', vendorId?: string, /** Only on these worksheets. */ sheetIds?: string[]): Promise<{ added: number }> {
  return addColumns(db, actor, masterWorkbookId, undefined, meta, kind, 'new', rule, vendorId ? [vendorId] : undefined, sheetIds);
}

async function addColumns(db: Database, admin: SessionUser, masterWorkbookId: string, header: string | undefined, meta: AuditMeta, kind: ReviewKind, mode: 'new' | 'copy', rule: false | 'missing' | 'after-other', vendorIds?: string[], sheetIds?: string[]): Promise<{ added: number }> {
  const onlyIfMissing = rule !== false;
  const settings = await getSettings(db);
  const has = kind === 'admin' ? isReviewColumn : isVendorCommentColumn;
  return db.transaction(async (tx) => {
    const [wb] = await tx.select({ id: masterWorkbooks.id }).from(masterWorkbooks).where(eq(masterWorkbooks.id, masterWorkbookId)).limit(1);
    if (!wb) throw notFound('Workbook not found');
    const sheets = await tx.select().from(masterSheets).where(and(eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt), isNull(masterSheets.extraForVendorWorkbookId), ...(sheetIds ? [inArray(masterSheets.id, sheetIds)] : []))).orderBy(asc(masterSheets.position));
    if (!sheets.length) throw conflict('This workbook has no worksheets.');
    let added = 0;
    for (const sh of sheets) {
      const { wb: locked, sheet } = await lockSheet(asDb(tx), sh.id);
      const cols = await tx.select().from(masterColumns).where(and(eq(masterColumns.sheetId, sh.id), isNull(masterColumns.archivedAt)));
      // With a vendor given, only the columns that vendor sees count (its own and the ones for every vendor).
      const sees = (c: (typeof cols)[number]) => {
        const only = forVendorsOf(c.options);
        return !vendorIds?.length || !only || only.some((v) => vendorIds.includes(v));
      };
      const mine = cols.filter((c) => has(c.options) && sees(c)).sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime() || x.position - y.position);
      if (rule === 'missing' && mine.length) continue;
      if (rule === 'after-other' && mine.length) {
        // A new round: add a column only when the other kind was added after this kind's newest one (Admin column after the vendor's, or the reverse).
        const other = cols.filter((c) => (kind === 'admin' ? isVendorCommentColumn(c.options) : isReviewColumn(c.options)) && sees(c));
        const newest = (l: typeof cols) => l.reduce((m, c) => Math.max(m, c.createdAt.getTime()), 0);
        if (!other.length || newest(mine) > newest(other)) continue;
      }
      const prev = mine[mine.length - 1];
      const copying = mode === 'copy' && kind === 'admin' && !!prev;
      const typed = (header ?? '').trim() || (copying ? `${splitHeaderDate(prev!.header).title} dt: {{date}}` : kind === 'admin' ? reviewHeaderFor(settings.adminLabel) : DEFAULT_VENDOR_HEADER);
      // {{date}} stays in the heading: each vendor's file shows the date of that vendor's own event (Admin column: the day the Admin
      // approved / asked for changes; vendor column: the day the vendor submitted).
      const name = typed;
      const col = await insertAddedColumn(asDb(tx), sh.id, cols, { header: name, owner: kind === 'admin' ? 'MASTER' : 'VENDOR', width: fittedWidth(name), options: { [flagOf(kind)]: true, ...(vendorIds?.length ? { forVendors: vendorIds } : {}) }, introducedVersion: workingVersion(locked) });
      if (copying) {
        const old = await tx.select().from(vendorResponses).where(and(eq(vendorResponses.masterSheetId, sh.id), eq(vendorResponses.masterColumnId, prev!.id)));
        if (old.length) {
          await tx.insert(vendorResponses).values(old.map((r) => ({ vendorSheetId: r.vendorSheetId, masterSheetId: r.masterSheetId, masterRowId: r.masterRowId, masterColumnId: col.id, value: r.value, formula: r.formula, version: 1, updatedBy: r.updatedBy })));
        }
      }
      await tx.update(masterSheets).set({ revision: sheet.revision + 1, updatedAt: new Date() }).where(eq(masterSheets.id, sh.id));
      await audit(asDb(tx), admin, meta, { action: kind === 'admin' ? 'master_column.review_added' : 'master_column.vendor_comment_added', entityType: 'master_column', entityId: col.id, masterWorkbookId, metadata: { sheetId: sh.id, header: name, ...(vendorIds?.length ? { vendorIds } : {}), ...(copying ? { copiedFrom: prev!.id } : {}), ...(onlyIfMissing ? { automatic: true } : {}) } });
      added++;
    }
    if (added) await touchWorkbook(asDb(tx), masterWorkbookId);
    return { added };
  });
}

/** Puts one added column in a worksheet: right after the last column that holds anything, with the borders and font of that column. */
async function insertAddedColumn(tx: Database, sheetId: string, cols: (typeof masterColumns.$inferSelect)[], values: { header: string; owner: 'MASTER' | 'VENDOR'; width: number; options: Record<string, unknown>; introducedVersion: number; createdAt?: Date }): Promise<{ id: string }> {
  // The new column goes right after the last column that holds anything (a heading or any cell text), not after the empty
  // columns that follow it; the empty ones move one place to the right.
  const filled = new Set((await tx.select({ id: masterCells.columnId }).from(masterCells).where(and(eq(masterCells.sheetId, sheetId), sql`${masterCells.value}->>'v' is not null and ${masterCells.value}->>'v' <> ''`)).groupBy(masterCells.columnId)).map((r) => r.id));
  const populated = cols.filter((c) => filled.has(c.id) || c.header.trim() !== '').sort((x, y) => y.position - x.position);
  const lead = populated[0];
  const position = lead ? lead.position + 1 : cols.reduce((m, c) => Math.max(m, c.position), -1) + 1;
  if (cols.some((c) => c.position >= position)) await tx.update(masterColumns).set({ position: sql`${masterColumns.position} + 1` }).where(and(eq(masterColumns.sheetId, sheetId), isNull(masterColumns.archivedAt), gte(masterColumns.position, position)));
  const [col] = await tx
    .insert(masterColumns)
    .values({ sheetId, position, dataType: 'TEXT', isRequired: false, visibleToVendors: true, ...values })
    .returning({ id: masterColumns.id });
  // The same table structure as the master: every row of the new column takes the borders and font of the column before it.
  if (lead) {
    const refCells = await tx.select({ rowId: masterCells.rowId, style: masterCells.style }).from(masterCells).where(and(eq(masterCells.sheetId, sheetId), eq(masterCells.columnId, lead.id)));
    const styled = refCells.map((r) => ({ sheetId, rowId: r.rowId, columnId: col!.id, value: null, style: Object.fromEntries(Object.entries(r.style ?? {}).filter(([k]) => !['bg', 'n', 'cl'].includes(k))) })).filter((r) => Object.keys(r.style).length);
    for (let i = 0; i < styled.length; i += 500) await tx.insert(masterCells).values(styled.slice(i, i + 500)).onConflictDoNothing();
  }
  return col!;
}

/**
 * New worksheets of a master that is already in use get the same added (Admin / vendor comment) columns as its other worksheets, in the
 * same order and for the same vendors. They keep the time the originals were added: "undo", "delete the n-th added column" and the
 * rounds of a review count the added columns of every worksheet in that order.
 */
export async function copyAddedColumns(tx: Database, masterWorkbookId: string, sheetIds: string[], actor: SessionUser, meta: AuditMeta): Promise<void> {
  const isAdded = (c: { options: unknown }) => isReviewColumn(c.options) || isVendorCommentColumn(c.options);
  const all = (
    await tx
      .select({ col: masterColumns })
      .from(masterColumns)
      .innerJoin(masterSheets, eq(masterSheets.id, masterColumns.sheetId))
      .where(and(eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt), isNull(masterSheets.extraForVendorWorkbookId), isNull(masterColumns.archivedAt)))
  ).map((r) => r.col);
  const bySheet = new Map<string, typeof all>();
  for (const c of all) if (!sheetIds.includes(c.sheetId) && isAdded(c)) bySheet.set(c.sheetId, [...(bySheet.get(c.sheetId) ?? []), c]);
  // The worksheet with the most added columns is the pattern (one added later by hand may have fewer).
  const pattern = [...bySheet.values()].sort((a, b) => b.length - a.length)[0]?.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.position - b.position) ?? [];
  if (!pattern.length) return;
  for (const sheetId of sheetIds) {
    const { wb, sheet } = await lockSheet(tx, sheetId);
    if (all.some((c) => c.sheetId === sheetId && isAdded(c))) continue;
    for (const p of pattern) {
      const cols = await tx.select().from(masterColumns).where(and(eq(masterColumns.sheetId, sheetId), isNull(masterColumns.archivedAt)));
      await insertAddedColumn(tx, sheetId, cols, { header: p.header, owner: p.owner, width: p.width, options: p.options as Record<string, unknown>, introducedVersion: workingVersion(wb), createdAt: p.createdAt });
    }
    await tx.update(masterSheets).set({ revision: sheet.revision + 1, updatedAt: new Date() }).where(eq(masterSheets.id, sheetId));
    await audit(tx, actor, meta, { action: 'master_column.added_columns_copied', entityType: 'master_sheet', entityId: sheetId, masterWorkbookId, metadata: { columns: pattern.length } });
  }
}

/** Which kinds of added column exist, and which one "Undo" would remove (the one added last). */
export async function reviewColumnState(db: Database, masterWorkbookId: string): Promise<{ admin: boolean; vendor: boolean; undo: ReviewKind | null; columns: { ordinal: number; kind: ReviewKind; header: string; forVendors: string[] | null; forVendorNames: string[] }[] }> {
  const rows = await db
    .select({ options: masterColumns.options, createdAt: masterColumns.createdAt, sheetId: masterColumns.sheetId, header: masterColumns.header })
    .from(masterColumns)
    .innerJoin(masterSheets, eq(masterSheets.id, masterColumns.sheetId))
    .where(and(eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt), isNull(masterColumns.archivedAt)));
  const added = rows.filter((r) => isReviewColumn(r.options) || isVendorCommentColumn(r.options));
  const newest = added.reduce<(typeof added)[number] | null>((m, r) => (!m || r.createdAt.getTime() >= m.createdAt.getTime() ? r : m), null);
  // The added columns of the first worksheet that has any, oldest first: the same order (ordinal) applies on every worksheet.
  const firstSheet = added.length ? added[0]!.sheetId : null;
  const first = added.filter((r) => r.sheetId === firstSheet).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const allIds = [...new Set(first.flatMap((r) => forVendorsOf(r.options) ?? []))];
  const names = new Map(allIds.length ? (await db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(inArray(vendors.id, allIds))).map((v) => [v.id, v.name] as const) : []);
  const list = first.map((r, ordinal) => ({ ordinal, kind: (isVendorCommentColumn(r.options) ? 'vendor' : 'admin') as ReviewKind, header: r.header, forVendors: forVendorsOf(r.options), forVendorNames: (forVendorsOf(r.options) ?? []).map((id) => names.get(id) ?? '') }));
  return {
    columns: list,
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
    const sheets = await tx.select().from(masterSheets).where(and(eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt), isNull(masterSheets.extraForVendorWorkbookId)));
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

/** Removes one added Admin / vendor column (the `ordinal`-th added one, oldest = 0) from every worksheet. It is archived, so history is kept. */
export async function removeReviewColumnAt(db: Database, admin: SessionUser, masterWorkbookId: string, ordinal: number, meta: AuditMeta): Promise<{ removed: number }> {
  return db.transaction(async (tx) => {
    const sheets = await tx.select().from(masterSheets).where(and(eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt), isNull(masterSheets.extraForVendorWorkbookId)));
    let removed = 0;
    for (const sh of sheets) {
      const { wb: locked, sheet } = await lockSheet(asDb(tx), sh.id);
      const added = (await tx.select().from(masterColumns).where(and(eq(masterColumns.sheetId, sh.id), isNull(masterColumns.archivedAt)))).filter((c) => isReviewColumn(c.options) || isVendorCommentColumn(c.options)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      const c = added[ordinal];
      if (!c) continue;
      await tx.update(masterColumns).set({ archivedAt: new Date(), archivedVersion: workingVersion(locked), updatedAt: new Date() }).where(eq(masterColumns.id, c.id));
      await audit(asDb(tx), admin, meta, { action: 'master_column.review_undone', entityType: 'master_column', entityId: c.id, masterWorkbookId, metadata: { sheetId: sh.id, header: c.header, kind: isVendorCommentColumn(c.options) ? 'vendor' : 'admin', deleted: true } });
      await tx.update(masterSheets).set({ revision: sheet.revision + 1, updatedAt: new Date() }).where(eq(masterSheets.id, sh.id));
      removed++;
    }
    if (removed) await touchWorkbook(asDb(tx), masterWorkbookId);
    return { removed };
  });
}
