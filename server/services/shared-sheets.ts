import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { DeliverSharedSheetsResult } from '../../shared/schemas/master-workbook.js';
import type { CopiedComments, CopyComments, DropSheetsInput } from '../../shared/schemas/shared-sheets.js';
import { shiftFormula, type AxisMap } from '../../shared/formula-shift.js';
import { uniqueSheetName } from '../../shared/sheet-names.js';
import type { Database } from '../db/client.js';
import { masterColumns, masterRows, masterSheets, vendorAssignments, vendorResponses, vendorSheets, vendorWorkbooks, vendors } from '../db/schema/index.js';
import { validationFailed } from '../http/errors.js';
import { recordActivity } from './audit.js';
import type { AuditMeta } from './admin.js';
import { asDb, createSheet, lockWorkbook } from './master-workbooks.js';
import { copyAddedColumns, ensureReviewColumn, forVendorsOf, isReviewColumn, isVendorCommentColumn } from './review-columns.js';
import { reviewVendorWorkbook } from './vendor-review.js';

/*
 * Flow: an Excel file dropped on a PACKAGE. Its ticked worksheets become ordinary worksheets of the master, shared by every vendor of
 * the package. Two steps, so that no vendor ever sees a half-filled worksheet:
 *   1. createSharedSheet: an empty master worksheet with a free name; the browser fills it with the ordinary save and picture upload.
 *   2. deliverSharedSheets: the same Admin / vendor comment columns as the other worksheets, then every allotted vendor gets them.
 * Vendors allotted later get them like every other master worksheet.
 *
 * A worksheet of the file whose name exists already is either replaced (same rows and columns: the browser saves the new content into the
 * existing worksheet, so its rows, its comment columns and every comment stay; step 2 only reopens the vendors' workbooks), or added as a
 * separate worksheet. When its rows or columns had changed, step 2 also copies each vendor's comments of the rows that are in both.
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
export async function deliverSharedSheets(db: Database, masterWorkbookId: string, input: DropSheetsInput, actor: SessionUser, meta: AuditMeta): Promise<DeliverSharedSheetsResult & { copies: CopiedComments[] }> {
  const ids = [...new Set(input.sheetIds)];
  const replacedIds = [...new Set(input.replacedIds ?? [])].filter((id) => !ids.includes(id));
  const { files, names, replaced, copies } = await db.transaction(async (tx) => {
    await lockWorkbook(asDb(tx), masterWorkbookId);
    const fromIds = (input.copies ?? []).map((c) => c.fromSheetId);
    const known = await tx
      .select({ id: masterSheets.id, name: masterSheets.name })
      .from(masterSheets)
      .where(and(inArray(masterSheets.id, [...ids, ...replacedIds, ...fromIds]), eq(masterSheets.masterWorkbookId, masterWorkbookId), isNull(masterSheets.archivedAt), isNull(masterSheets.extraForVendorWorkbookId)))
      .orderBy(asc(masterSheets.position));
    const sheets = known.filter((s) => ids.includes(s.id));
    if (known.length !== new Set([...ids, ...replacedIds, ...fromIds]).size) throw validationFailed([{ path: 'sheetIds', message: 'Each worksheet must be an active worksheet of this master workbook' }]);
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
    const copies: CopiedComments[] = [];
    for (const c of input.copies ?? []) {
      const done = await copyComments(asDb(tx), c, files.map((f) => f.id));
      copies.push(done);
      await recordActivity(tx, { actorUserId: actor.id, actorRole: actor.role, action: 'vendor_sheet.comments_copied', entityType: 'master_sheet', entityId: c.toSheetId, masterWorkbookId, metadata: { fromSheetId: c.fromSheetId, rows: c.rows.length, copied: done.copied, notCopied: done.notCopied }, ...meta });
    }
    return { files, names: sheets.map((s) => s.name), replaced: known.filter((s) => replacedIds.includes(s.id)).map((s) => s.name), copies };
  });

  // Every vendor can comment on the new worksheets, also when the other worksheets have no comment column (any more).
  if (ids.length) for (const f of files) await ensureReviewColumn(db, actor, masterWorkbookId, meta, 'vendor', 'missing', f.vendorId, ids);

  const list = (what: string, l: string[]) => (l.length ? [`${what}${l.length === 1 ? '' : 's'} ${what.startsWith('New') ? 'added' : 'replaced'}: ${l.join(', ')}`] : []);
  const comment = [...list('New worksheet', names), ...list('Worksheet', replaced)].join('. ').slice(0, 2000);
  const reopened: string[] = [];
  const notReopened: string[] = [];
  for (const f of files) {
    if (f.status !== 'SUBMITTED' && f.status !== 'ACCEPTED') continue;
    try {
      await reviewVendorWorkbook(db, actor, f.id, { action: 'reopen', comment }, meta);
      reopened.push(f.vendor);
    } catch {
      notReopened.push(f.vendor); // reported to the Admin, who can reopen it with the button
    }
  }
  return { vendors: files.map((f) => f.vendor), reopened, notReopened, frozen: files.filter((f) => f.frozenAt).map((f) => f.vendor), copies };
}

/**
 * Every vendor's comments (Admin and vendor comment columns) of the old worksheet, for the rows that are in the new one as well, plus the
 * answers in columns that vendors fill in. The old worksheet keeps its own. Each keeps its writer and its time, which the dates in the
 * headings of the comment columns are taken from.
 */
async function copyComments(tx: Database, input: CopyComments, vendorWorkbookIds: string[]): Promise<CopiedComments> {
  const { fromSheetId, toSheetId } = input;
  const result: CopiedComments = { sheetId: toSheetId, copied: 0, notCopied: 0 };
  if (!vendorWorkbookIds.length || !input.rows.length) return result;
  const columnsOf = (id: string) => tx.select().from(masterColumns).where(and(eq(masterColumns.sheetId, id), isNull(masterColumns.archivedAt))).orderBy(asc(masterColumns.position));
  const rowsOf = async (id: string) => (await tx.select({ id: masterRows.id }).from(masterRows).where(and(eq(masterRows.sheetId, id), isNull(masterRows.archivedAt))).orderBy(asc(masterRows.position))).map((r) => r.id);
  const oldCols = await columnsOf(fromSheetId);
  const newCols = await columnsOf(toSheetId);
  const oldRows = await rowsOf(fromSheetId);
  const newRows = await rowsOf(toSheetId);

  const isAdded = (c: (typeof oldCols)[number]) => isReviewColumn(c.options) || isVendorCommentColumn(c.options);
  const byId = new Map([...oldCols, ...newCols].map((c) => [c.id, c]));
  const colTo = new Map<string, string>();
  for (const [from, to] of input.columns) {
    const [o, n] = [byId.get(from), byId.get(to)];
    if (o?.sheetId === fromSheetId && n?.sheetId === toSheetId && !isAdded(o) && !isAdded(n)) colTo.set(from, to);
  }
  // The n-th comment column of a kind, for the same vendors, in the order they were added.
  const groups = (cols: typeof oldCols) => {
    const m = new Map<string, string[]>();
    for (const c of cols.filter(isAdded).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.position - b.position)) {
      const key = `${isReviewColumn(c.options) ? 'admin' : 'vendor'}|${(forVendorsOf(c.options) ?? []).sort().join(',')}`;
      m.set(key, [...(m.get(key) ?? []), c.id]);
    }
    return m;
  };
  const newGroups = groups(newCols);
  for (const [key, list] of groups(oldCols)) list.forEach((id, i) => { const to = newGroups.get(key)?.[i]; if (to) colTo.set(id, to); });

  const inNew = new Set(newRows);
  const inOld = new Set(oldRows);
  const rowTo = new Map(input.rows.filter(([from, to]) => inOld.has(from) && inNew.has(to)));
  const axis = (from: string[], to: string[], map: Map<string, string>): AxisMap => {
    const place = new Map(to.map((id, i) => [id, i]));
    return { to: from.map((id) => place.get(map.get(id) ?? '') ?? null), size: to.length };
  };
  const moved = { rows: axis(oldRows, newRows, rowTo), cols: axis(oldCols.map((c) => c.id), newCols.map((c) => c.id), colTo) };

  const sheetsOf = async (id: string) => tx.select({ id: vendorSheets.id, file: vendorSheets.vendorWorkbookId }).from(vendorSheets).where(and(eq(vendorSheets.masterSheetId, id), inArray(vendorSheets.vendorWorkbookId, vendorWorkbookIds), isNull(vendorSheets.archivedAt)));
  const target = new Map((await sheetsOf(toSheetId)).map((s) => [s.file, s.id]));
  const from = new Map((await sheetsOf(fromSheetId)).map((s) => [s.id, target.get(s.file)]));
  if (!from.size) return result;
  const answers = await tx.select().from(vendorResponses).where(and(eq(vendorResponses.masterSheetId, fromSheetId), inArray(vendorResponses.vendorSheetId, [...from.keys()])));
  const values: (typeof vendorResponses.$inferInsert)[] = [];
  for (const a of answers) {
    const sheet = from.get(a.vendorSheetId);
    const row = rowTo.get(a.masterRowId);
    const old = byId.get(a.masterColumnId);
    if (!sheet || !row || !old) continue;
    // In the Admin's own columns a stored value is the Admin's change for one vendor's file: the new worksheet shows the new content there.
    if (!isAdded(old) && old.owner !== 'VENDOR') continue;
    const column = colTo.get(a.masterColumnId);
    if (!column) {
      if (a.value !== null && a.value !== '') result.notCopied++;
      continue;
    }
    values.push({ vendorSheetId: sheet, masterSheetId: toSheetId, masterRowId: row, masterColumnId: column, value: a.value, formula: a.formula ? shiftFormula(a.formula, (name) => (name === null ? moved : undefined)) : null, version: 1, updatedBy: a.updatedBy, createdAt: a.createdAt, updatedAt: a.updatedAt });
    if (a.value !== null && a.value !== '') result.copied++;
  }
  for (let i = 0; i < values.length; i += 500) await tx.insert(vendorResponses).values(values.slice(i, i + 500)).onConflictDoNothing();
  return result;
}
