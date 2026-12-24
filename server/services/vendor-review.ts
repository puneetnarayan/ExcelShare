import { isHeadingEcho } from '../../shared/heading-echo.js';
import { ensureReviewColumn } from './review-columns.js';
import { compareWorkbook } from './comparison.js';
import { overlayWorkDates } from './work-dates.js';
import { and, desc, eq, sql } from 'drizzle-orm';
import { effectiveCellAccess, type CellSettings, type SaveVendorResponsesInput, type VendorSheetDocument, type VendorCell } from '../../shared/sheet-document.js';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { AdminVendorWorkbookDetail, ReviewInput, SubmissionHistoryItem } from '../../shared/schemas/review.js';
import { assertTestCodeForChange } from '../config/test-records.js';
import type { Database } from '../db/client.js';
import { masterWorkbooks, procurementCategories, vendorAssignments, submissions, users, vendorResponses, vendorWorkbooks, vendors } from '../db/schema/index.js';
import { conflict, notFound } from '../http/errors.js';
import type { AuditMeta } from './admin.js';
import { recordActivity } from './audit.js';
import { getSheetDocument } from './sheet-document.js';
import { withoutRemovals } from './vendor-removals.js';
import { imagesForVendor } from '../../shared/sheet-images.js';
import { listSheetsFor, requireVendorSheet, writeVendorResponses } from './vendor-sheets.js';

/*
 * Admin side of the vendor workflow: open any vendor's workbook, edit it (including cells locked for vendors), and
 * review submissions. Nothing here touches master_* tables; every value goes to THAT vendor workbook's responses.
 */

async function loadWorkbook(db: Database, id: string) {
  const [wb] = await db.select().from(vendorWorkbooks).where(eq(vendorWorkbooks.id, id)).limit(1);
  if (!wb) throw notFound();
  return wb;
}

export async function listSubmissionHistory(db: Database, vendorWorkbookId: string): Promise<SubmissionHistoryItem[]> {
  const rows = await db
    .select({ s: submissions, by: users.displayName })
    .from(submissions)
    .leftJoin(users, eq(users.id, submissions.submittedBy))
    .where(eq(submissions.vendorWorkbookId, vendorWorkbookId))
    .orderBy(desc(submissions.roundNumber));
  return rows.map(({ s, by }) => ({
    round: s.roundNumber,
    status: s.status,
    submittedAt: s.submittedAt.toISOString(),
    submittedBy: by,
    reviewedAt: s.reviewedAt?.toISOString() ?? null,
    reviewComment: s.reviewComment,
    reopenedAt: s.reopenedAt?.toISOString() ?? null,
    reopenReason: s.reopenReason,
  }));
}

export async function getAdminVendorWorkbook(db: Database, id: string): Promise<AdminVendorWorkbookDetail> {
  const wb = await loadWorkbook(db, id);
  const [info] = await db
    .select({ vendorCode: vendors.code, vendorName: vendors.name, masterName: masterWorkbooks.name, pkgCode: procurementCategories.code, pkgName: procurementCategories.name, deptName: sql<string>`coalesce((select d.name from departments d where d.id = ${procurementCategories.departmentId}), '')` })
    .from(vendorWorkbooks)
    .innerJoin(vendors, eq(vendors.id, vendorWorkbooks.vendorId))
    .innerJoin(masterWorkbooks, eq(masterWorkbooks.id, vendorWorkbooks.masterWorkbookId))
    .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
    .where(eq(vendorWorkbooks.id, id))
    .limit(1);
  return {
    id: wb.id,
    code: wb.code,
    name: wb.name,
    fileName: `${wb.code}.xlsx`,
    status: wb.status,
    vendorId: wb.vendorId,
    vendorCode: info?.vendorCode ?? '',
    vendorName: info?.vendorName ?? '',
    masterWorkbookId: wb.masterWorkbookId,
    masterWorkbookName: info?.masterName ?? '',
    packageCode: info?.pkgCode ?? '',
    packageName: info?.pkgName ?? '',
    departmentName: info?.deptName ?? '',
    canEdit: true,
    sheets: await listSheetsFor(db, wb.id),
    submissions: await listSubmissionHistory(db, wb.id),
    review: null,
  };
}

/**
 * The Admin's view of one vendor workbook: every column (hidden ones too) and every cell is editable, master formulas are
 * visible, and this vendor's saved values are laid over the master's. Served in the vendor document format so the same
 * spreadsheet engine and save path (cell edits keyed by row and column id) are used.
 */
export async function getAdminVendorSheetDocument(db: Database, vendorWorkbookId: string, masterSheetId: string, masterKey?: string | null): Promise<VendorSheetDocument> {
  const wb = await loadWorkbook(db, vendorWorkbookId);
  const vs = await requireVendorSheet(db, wb.id, masterSheetId);
  const master = await withoutRemovals(db, wb.id, masterSheetId, await getSheetDocument(db, masterSheetId, masterKey));
  const responses = (await db.select({ masterRowId: vendorResponses.masterRowId, masterColumnId: vendorResponses.masterColumnId, value: vendorResponses.value, formula: vendorResponses.formula, version: vendorResponses.version }).from(vendorResponses).where(eq(vendorResponses.vendorSheetId, vs.id))).filter((r) => !isHeadingEcho(r.value)); // a saved column title is not content
  const respByKey = new Map(responses.map((r) => [`${r.masterRowId}|${r.masterColumnId}`, r]));
  const byPos = new Map(master.cells.map((c) => [`${c.r}|${c.c}`, c]));

  // The Admin edits everything, but the header icons still show what is locked FOR THE VENDOR (vendorLocked).
  // Columns added for one other vendor are not part of this vendor's file.
  const keep = master.columns.map((c, i) => (!c.forVendors || c.forVendors.includes(wb.vendorId) ? i : -1)).filter((i) => i >= 0);
  const newIdx = new Map(keep.map((old, n) => [old, n] as const));
  const flatCols = keep.map((i) => master.columns[i]!).map((c) => ({ ...c, owner: 'VENDOR' as const, visibleToVendors: true, vendorLocked: c.owner !== 'VENDOR' || !c.visibleToVendors }));
  const flatRows = master.rows.map((r) => ({ ...r, isLocked: false, vendorEditable: true, vendorLocked: r.isLocked }));
  const { columns, rows } = await overlayWorkDates(db, wb.id, vs.id, flatCols, flatRows);
  const cells: VendorCell[] = [];
  for (let r = 0; r < rows.length; r++) {
    for (const [oldC, c] of newIdx) {
      const m = byPos.get(`${r}|${oldC}`);
      const resp = respByKey.get(`${rows[r]!.id}|${columns[c]!.id}`);
      // The permission flags are the vendor's concern; the Admin edits everything, so they are not sent.
      let p: CellSettings | undefined;
      if (m?.p) {
        const { visible: _v, vendorEditable: _e, ...rest } = m.p;
        void _v;
        void _e;
        if (Object.keys(rest).length) p = rest;
        // keep the flags out of the access check but remember the cell can still carry rules
      }
      const eff = effectiveCellAccess(master.columns[oldC]!, master.rows[r]!, m?.p ?? null);
      const fallback = eff.visible && eff.editable ? (m?.p?.defaultValue ?? master.columns[oldC]!.defaultValue ?? m?.v ?? null) : (m?.v ?? null);
      const value = resp ? resp.value : fallback;
      const formula = resp ? resp.formula : m?.f;
      if (value === null && !formula && !m?.s && !p && !resp) continue;
      const out: VendorCell = { r, c, v: value };
      if (formula) out.f = formula;
      if (m?.s) out.s = m.s;
      if (p) out.p = p;
      if (resp) out.ver = resp.version;
      cells.push(out);
    }
  }
  // Cells the vendor wrote or changed since the Admin's last decision (or since allotment): last writer of the cell is not the Admin.
  let since = wb.createdAt;
  for (const sub of await db.select({ reviewedAt: submissions.reviewedAt, reopenedAt: submissions.reopenedAt }).from(submissions).where(eq(submissions.vendorWorkbookId, wb.id))) for (const d of [sub.reviewedAt, sub.reopenedAt]) if (d && d > since) since = d;
  const rowIdx = new Map(rows.map((r, i) => [r.id, i]));
  const colIdx = new Map(columns.map((c, i) => [c.id, i]));
  // The database picks the last entry of each cell of THIS worksheet and sends only the cells to mark (the whole workbook's history used to be read for every worksheet).
  const marked = (await db.execute(sql`
    select row_id, column_id from (
      select distinct on (row_id, column_id) row_id, column_id, changed_by_role, created_at
        from cell_change_history
       where vendor_workbook_id = ${wb.id} and scope = 'VENDOR' and sheet_id = ${masterSheetId}
       order by row_id, column_id, created_at desc, id desc) h
     where changed_by_role is distinct from 'ADMIN' and date_trunc('milliseconds', created_at) > ${since.toISOString()}::timestamptz
     order by created_at`)) as unknown as { rows: { row_id: string; column_id: string }[] };
  const edited: { r: number; c: number }[] = [];
  for (const m of marked.rows) {
    const r = rowIdx.get(m.row_id);
    const c = colIdx.get(m.column_id);
    if (r !== undefined && c !== undefined) edited.push({ r, c });
  }
  const [assignment] = await db.select({ changeColour: vendorAssignments.changeColour }).from(vendorAssignments).where(eq(vendorAssignments.id, wb.assignmentId)).limit(1);
  return { vendorWorkbookId: wb.id, masterSheetId, name: master.name, canEdit: true, columns, rows, cells, styles: master.styles, config: { ...master.config, merges: master.config.merges.filter((m) => { for (let c = m.c1; c <= m.c2; c++) if (!newIdx.has(c)) return false; return true; }).map((m) => ({ ...m, c1: newIdx.get(m.c1)!, c2: newIdx.get(m.c2)! })), freezeColumns: keep.filter((i) => i < master.config.freezeColumns).length }, edited, images: imagesForVendor(master.images ?? [], newIdx, master.columns.length), ...(master.extra ? { extra: true } : {}), ...(assignment?.changeColour ? { changeColour: assignment.changeColour } : {}) };
}

export async function saveAdminVendorResponses(db: Database, admin: SessionUser, vendorWorkbookId: string, masterSheetId: string, input: SaveVendorResponsesInput, meta: AuditMeta) {
  const wb = await loadWorkbook(db, vendorWorkbookId);
  assertTestCodeForChange(wb.code, 'workbook');
  return writeVendorResponses(db, admin, wb, masterSheetId, input, meta, true);
}

/** Approve a submitted workbook, or send it back (request changes / reopen). Previous answers are always kept. */
export async function reviewVendorWorkbook(db: Database, admin: SessionUser, vendorWorkbookId: string, input: ReviewInput, meta: AuditMeta) {
  const pre = await loadWorkbook(db, vendorWorkbookId);
  assertTestCodeForChange(pre.code, 'workbook');
  if (input.action === 'approve') {
    // Final approval needs every row to end in "Point closed", written by the Admin.
    const cmp = await compareWorkbook(db, pre.masterWorkbookId, { vendorIds: [pre.vendorId] });
    const mine = cmp.vendors.find((v) => v.vendorWorkbookId === vendorWorkbookId);
    if (mine && mine.rowsClosed < mine.rowsTotal) throw conflict(`Final approval needs every row to end in "Point closed" (${mine.rowsClosed} of ${mine.rowsTotal} rows are closed).`);
  }
  const result = await db.transaction(async (tx) => {
    const [wb] = await tx.select().from(vendorWorkbooks).where(eq(vendorWorkbooks.id, vendorWorkbookId)).for('update').limit(1);
    if (!wb) throw notFound();
    const [round] = await tx.select().from(submissions).where(eq(submissions.vendorWorkbookId, wb.id)).orderBy(desc(submissions.roundNumber)).limit(1);
    const now = new Date();
    const comment = input.comment?.trim() || null;
    if (input.action === 'approve') {
      if (wb.status !== 'SUBMITTED' || !round) throw conflict('Only a submitted workbook can be approved.');
      await tx.update(submissions).set({ status: 'ACCEPTED', reviewedBy: admin.id, reviewedAt: now, reviewComment: comment }).where(and(eq(submissions.vendorWorkbookId, wb.id), eq(submissions.roundNumber, round.roundNumber)));
      await tx.update(vendorWorkbooks).set({ status: 'ACCEPTED', updatedAt: now, lastActivityAt: now }).where(eq(vendorWorkbooks.id, wb.id));
    } else {
      if ((wb.status !== 'SUBMITTED' && wb.status !== 'ACCEPTED') || !round) throw conflict('Only a submitted or approved workbook can be reopened.');
      await tx
        .update(submissions)
        .set({ status: 'REOPENED', reviewedBy: round.reviewedBy ?? admin.id, reviewedAt: round.reviewedAt ?? now, reviewComment: comment, reopenedBy: admin.id, reopenedAt: now, reopenReason: comment })
        .where(and(eq(submissions.vendorWorkbookId, wb.id), eq(submissions.roundNumber, round.roundNumber)));
      await tx.update(vendorWorkbooks).set({ status: 'REOPENED', updatedAt: now, lastActivityAt: now }).where(eq(vendorWorkbooks.id, wb.id));
    }
    await recordActivity(tx as unknown as Database, {
      actorUserId: admin.id,
      actorRole: admin.role,
      ...meta,
      action: input.action === 'approve' ? 'vendor_workbook.approved' : 'vendor_workbook.reopened',
      entityType: 'vendor_workbook',
      entityId: wb.id,
      vendorId: wb.vendorId,
      vendorWorkbookId: wb.id,
      masterWorkbookId: wb.masterWorkbookId,
      metadata: { round: round?.roundNumber, hasComment: !!comment, from: wb.status },
    });
    return { status: input.action === 'approve' ? ('ACCEPTED' as const) : ('REOPENED' as const), round: round?.roundNumber ?? null };
  });
  // Sending the file back for changes: the vendor's own column is there for the reply (added once; never blocks the review).
  if (input.action !== 'approve') {
    try {
      await ensureReviewColumn(db, admin, pre.masterWorkbookId, meta, 'vendor', 'after-other', pre.vendorId);
    } catch {
      /* the Admin can still add the column with the button */
    }
  }
  return result;
}


/** The Admin corrects the date the latest submission is shown with (and so the date in the vendor comment column header). */
export async function setSubmissionDate(db: Database, admin: SessionUser, vendorWorkbookId: string, filledOn: Date, meta: AuditMeta): Promise<{ submittedAt: string }> {
  const wb = await loadWorkbook(db, vendorWorkbookId);
  assertTestCodeForChange(wb.code, 'workbook');
  if (filledOn.getTime() > Date.now() + 24 * 3_600_000) throw conflict('The date cannot be in the future.');
  const [round] = await db.select().from(submissions).where(eq(submissions.vendorWorkbookId, wb.id)).orderBy(desc(submissions.roundNumber)).limit(1);
  if (!round) throw conflict('This workbook has not been submitted yet.');
  await db.update(submissions).set({ submittedAt: filledOn }).where(and(eq(submissions.vendorWorkbookId, wb.id), eq(submissions.roundNumber, round.roundNumber)));
  await recordActivity(db, { actorUserId: admin.id, actorRole: admin.role, action: 'vendor_workbook.submission_date_set', entityType: 'vendor_workbook', entityId: wb.id, masterWorkbookId: wb.masterWorkbookId, metadata: { workbook: wb.code, round: round.roundNumber, was: round.submittedAt.toISOString(), now: filledOn.toISOString() }, ...meta });
  return { submittedAt: filledOn.toISOString() };
}
