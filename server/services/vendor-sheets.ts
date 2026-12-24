import { isHeadingEcho } from '../../shared/heading-echo.js';
import { getExcelProtection } from './excel-password.js';
import { ensureReviewColumn, forVendorsOf } from './review-columns.js';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { checkCellValue, type CellScalar } from '../../shared/cell-values.js';
import { can } from '../authz/permissions.js';
import { loadAccessibleVendorWorkbook } from '../authz/vendor-access.js';
import type { SessionUser } from '../../shared/schemas/auth.js';
import {
  checkValidationRule,
  effectiveCellAccess,
  effectiveValidation,
  type CellSettings,
  type DocColumn,
  type DocRow,
  type SaveVendorResponsesInput,
  type SheetConfig,
  type VendorCell,
  type VendorSheetDocument,
} from '../../shared/sheet-document.js';
import type { Database } from '../db/client.js';
import { orUntilMigrated } from '../db/tolerant.js';
import {
  cellChangeHistory,
  masterCells,
  masterColumns,
  masterRows,
  masterSheetImages,
  masterSheets,
  masterWorkbooks,
  procurementCategories,
  submissions,
  users,
  vendorAssignments,
  vendorResponses,
  vendorSheets,
  vendorWorkbooks,
} from '../db/schema/index.js';
import { conflict, forbidden, notFound, validationFailed } from '../http/errors.js';
import { recordActivity } from './audit.js';
import { overlayWorkDates } from './work-dates.js';
import type { AuditMeta } from './admin.js';
import { getSheetDocument } from './sheet-document.js';
import { withoutRemovals } from './vendor-removals.js';
import { imagesForVendor } from '../../shared/sheet-images.js';
import { netChangesSince } from './master-changes.js';
import { resolveChangeColour } from '../../shared/schemas/assignment.js';

/*
 * Vendor side of the spreadsheet engine.
 *
 * Isolation rules (all enforced here, on the server):
 *  - A vendor reaches a workbook only through loadAccessibleVendorWorkbook (404 for anyone
 *    else's, so existence is not revealed).
 *  - Hidden columns/cells are REMOVED from the response; their values never leave the server.
 *  - Master (non-editable) cells are sent as values only: master formulas stay private.
 *  - Every write is checked cell by cell with effectiveCellAccess + validation. One bad cell
 *    rejects the whole batch (nothing is partially applied).
 *  - Vendor data goes ONLY to vendor_responses. master_cells is never written from here.
 */

export const EDITABLE_STATUSES = new Set(['NOT_STARTED', 'IN_PROGRESS', 'REOPENED']);

export interface VendorWorkbookListItem {
  id: string;
  code: string;
  name: string;
  fileName: string;
  status: string;
  vendorId: string;
  packageCode: string;
  packageName: string;
  sheets: { id: string; name: string }[];
}

export interface ListedSheet {
  id: string;
  name: string;
  position: number;
  /** An extra worksheet, added for this vendor only. */
  extra?: boolean;
  /** Whether the worksheet has pictures. The page loads such a worksheet when the workbook opens; the others when their tab is clicked. */
  pictures?: boolean;
}
export async function listSheetsFor(db: Database, vendorWorkbookId: string): Promise<ListedSheet[]> {
  const base = { id: masterSheets.id, name: masterSheets.name, position: masterSheets.position };
  const flags = {
    extra: sql<boolean>`${masterSheets.extraForVendorWorkbookId} is not null`,
    pictures: sql<boolean>`exists (select 1 from ${masterSheetImages} where ${masterSheetImages.masterSheetId} = ${masterSheets.id})`,
  };
  const where = and(eq(vendorSheets.vendorWorkbookId, vendorWorkbookId), isNull(vendorSheets.archivedAt), isNull(masterSheets.archivedAt));
  return orUntilMigrated<ListedSheet[]>(
    () => db.select({ ...base, ...flags }).from(vendorSheets).innerJoin(masterSheets, eq(masterSheets.id, vendorSheets.masterSheetId)).where(where).orderBy(asc(masterSheets.position)),
    // Before the pictures / extra worksheets migrations: without the two flags the page loads every worksheet at once.
    () => db.select(base).from(vendorSheets).innerJoin(masterSheets, eq(masterSheets.id, vendorSheets.masterSheetId)).where(where).orderBy(asc(masterSheets.position)),
  );
}

export async function listVendorWorkbooks(db: Database, user: SessionUser): Promise<VendorWorkbookListItem[]> {
  const rows = await db
    .select({
      id: vendorWorkbooks.id,
      code: vendorWorkbooks.code,
      name: vendorWorkbooks.name,
      status: vendorWorkbooks.status,
      vendorId: vendorWorkbooks.vendorId,
      packageCode: procurementCategories.code,
      packageName: procurementCategories.name,
    })
    .from(vendorWorkbooks)
    .innerJoin(masterWorkbooks, eq(masterWorkbooks.id, vendorWorkbooks.masterWorkbookId))
    .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
    // A vendor user only ever lists the workbooks of THEIR vendor that were allotted to THEIR e-mail; ids come from the session.
    .where(
      user.role === 'ADMIN'
        ? undefined
        : and(
            eq(vendorWorkbooks.vendorId, user.vendor?.id ?? '00000000-0000-0000-0000-000000000000'),
            sql`exists (select 1 from vendor_assignments va where va.id = ${vendorWorkbooks.assignmentId} and va.status = 'ACTIVE')`,
            sql`exists (select 1 from vendor_workbook_users vwu where vwu.vendor_workbook_id = ${vendorWorkbooks.id} and vwu.user_id = ${user.id})`,
          ),
    )
    .orderBy(asc(vendorWorkbooks.code));
  const out: VendorWorkbookListItem[] = [];
  for (const r of rows)
    out.push({
      ...r,
      fileName: `${r.code}.xlsx`,
      sheets: await listSheetsFor(db, r.id),
    });
  return out;
}

export async function getVendorWorkbook(db: Database, user: SessionUser, vendorWorkbookId: string) {
  const wb = await loadAccessibleVendorWorkbook(db, user, vendorWorkbookId);
  const [pkg] = await db
    .select({
      code: procurementCategories.code,
      name: procurementCategories.name,
      deptName: sql<string>`coalesce((select d.name from departments d where d.id = ${procurementCategories.departmentId}), '')`,
    })
    .from(masterWorkbooks)
    .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
    .where(eq(masterWorkbooks.id, wb.masterWorkbookId))
    .limit(1);
  const [last] = await db.select().from(submissions).where(eq(submissions.vendorWorkbookId, wb.id)).orderBy(desc(submissions.roundNumber)).limit(1);
  const review =
    last && (last.status === 'REOPENED' || last.status === 'ACCEPTED')
      ? { status: last.status, comment: last.status === 'REOPENED' ? (last.reopenReason ?? last.reviewComment) : last.reviewComment, at: (last.reopenedAt ?? last.reviewedAt)?.toISOString() ?? null, round: last.roundNumber }
      : null;
  return {
    id: wb.id,
    code: wb.code,
    name: wb.name,
    fileName: `${wb.code}.xlsx`,
    status: wb.status,
    frozen: wb.frozen,
    /** Salted hash only (never the password): the vendor's Excel file is protected with it. */
    excelProtection: await getExcelProtection(db, wb.id),
    review,
    packageCode: pkg?.code ?? '',
    packageName: pkg?.name ?? '',
    departmentName: pkg?.deptName ?? '',
    canEdit: can(user.role, 'vendorResponses:write') && EDITABLE_STATUSES.has(wb.status) && !wb.frozen,
    sheets: await listSheetsFor(db, wb.id),
  };
}

export async function requireVendorSheet(db: Database, vendorWorkbookId: string, masterSheetId: string) {
  const [vs] = await db
    .select()
    .from(vendorSheets)
    .where(
      and(
        eq(vendorSheets.vendorWorkbookId, vendorWorkbookId),
        eq(vendorSheets.masterSheetId, masterSheetId),
        isNull(vendorSheets.archivedAt),
      ),
    )
    .limit(1);
  if (!vs) throw notFound();
  return vs;
}

const isEmptyValue = (v: CellScalar | undefined) => v === null || v === undefined || v === '';

// ================================================================== read
export async function getVendorSheetDocument(
  db: Database,
  user: SessionUser,
  vendorWorkbookId: string,
  masterSheetId: string,
  masterKey?: string | null,
): Promise<VendorSheetDocument> {
  const wb = await loadAccessibleVendorWorkbook(db, user, vendorWorkbookId);
  const vs = await requireVendorSheet(db, wb.id, masterSheetId);
  // Independent reads go out together (each one is a round trip to the database).
  const changesP = netChangesSince(db, wb.masterWorkbookId, wb.createdAt, masterSheetId);
  const assignmentP = orUntilMigrated(
    () => db.select({ changeColour: vendorAssignments.changeColour }).from(vendorAssignments).where(eq(vendorAssignments.id, wb.assignmentId)).limit(1),
    async () => [] as { changeColour: string | null }[],
  );
  changesP.catch(() => undefined);
  assignmentP.catch(() => undefined);
  const [master, allResponses] = await Promise.all([getSheetDocument(db, masterSheetId, masterKey).then((m) => withoutRemovals(db, wb.id, masterSheetId, m)), db.select({ masterRowId: vendorResponses.masterRowId, masterColumnId: vendorResponses.masterColumnId, value: vendorResponses.value, formula: vendorResponses.formula, version: vendorResponses.version, updatedBy: vendorResponses.updatedBy }).from(vendorResponses).where(eq(vendorResponses.vendorSheetId, vs.id))]);
  const responses = allResponses.filter((r) => !isHeadingEcho(r.value)); // a column title that an older version saved as an answer is not content
  const respByKey = new Map(responses.map((r) => [`${r.masterRowId}|${r.masterColumnId}`, r]));
  // An Admin may edit cells that are locked for vendors; that value lives in this vendor's own responses and is shown
  // (read-only) here. A vendor's own earlier answer in a cell that was locked afterwards is NOT shown: the master value is.
  const writerIds = [...new Set(responses.map((r) => r.updatedBy).filter((x): x is string => !!x))];
  const adminWriters = new Set(writerIds.length ? (await db.select({ id: users.id }).from(users).where(and(inArray(users.id, writerIds), eq(users.role, 'ADMIN')))).map((u) => u.id) : []);

  // Hidden columns are dropped; remember how master column indexes map to the filtered ones.
  const colMap = new Map<number, number>();
  const columns: DocColumn[] = [];
  master.columns.forEach((c, i) => {
    if (!c.visibleToVendors) return;
    if (c.forVendors && !c.forVendors.includes(wb.vendorId)) return; // added for another vendor
    colMap.set(i, columns.length);
    columns.push(c);
  });
  const dated = await overlayWorkDates(db, wb.id, vs.id, columns, master.rows);
  // Earlier rounds are locked for the vendor: only the newest vendor column can be written in. Earlier vendor columns and
  // every Admin column stay visible, read-only, with what was written in them.
  const mine = master.columns.filter((c) => c.vendorComment && (!c.forVendors || c.forVendors.includes(wb.vendorId)));
  const newestVendorCol = mine[mine.length - 1]?.id ?? null;
  const lockedComment = new Set(mine.filter((c) => c.id !== newestVendorCol).map((c) => c.id));
  columns.splice(0, columns.length, ...dated.columns.map((c) => (lockedComment.has(c.id) ? { ...c, owner: 'MASTER' as const } : c)));
  const rows = dated.rows;
  const cellByPos = new Map(master.cells.map((c) => [`${c.r}|${c.c}`, c]));

  const cells: VendorCell[] = [];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    for (const [oldC, newC] of colMap) {
      const col = master.columns[oldC]!;
      const m = cellByPos.get(`${r}|${oldC}`);
      const settings = m?.p ?? null;
      const access = lockedComment.has(col.id) ? { ...effectiveCellAccess(col, row, settings), editable: false } : effectiveCellAccess(col, row, settings);
      if (!access.visible) continue; // hidden cell: nothing about it is sent
      const resp = respByKey.get(`${row.id}|${col.id}`);
      if (!access.editable) {
        const override = resp && (lockedComment.has(col.id) || (resp.updatedBy && adminWriters.has(resp.updatedBy))) ? resp : undefined;
        if (m || override) {
          const out: VendorCell = { r, c: newC, v: override ? override.value : m!.v };
          if (m?.s) out.s = m.s; // master formulas are NOT sent, only the value
          // A cell locked by its own setting inside an otherwise editable column / row must still read as locked on the other side
          // (the screen and the Excel file work it out from the column, the row and this cell).
          if (!lockedComment.has(col.id) && effectiveCellAccess(columns[newC]!, row, null).editable) out.p = { vendorEditable: false };
          cells.push(out);
        }
        continue;
      }
      const fallback = settings?.defaultValue ?? col.defaultValue ?? m?.v ?? null;
      const out: VendorCell = { r, c: newC, v: resp ? resp.value : fallback };
      if (resp?.formula) out.f = resp.formula;
      else if (!resp && master.extra && m?.f) out.f = m.f; // an extra worksheet keeps the formulas of the file it came from
      if (m?.s) out.s = m.s;
      if (settings) out.p = settings;
      if (resp) out.ver = resp.version;
      if (!isEmptyValue(out.v) || out.f || out.s || out.p || out.ver) cells.push(out);
      else
        cells.push({
          r,
          c: newC,
          v: null,
          ...(settings ? { p: settings } : {}),
        });
    }
  }

  // Merges that touch a hidden column are dropped; the rest are re-indexed.
  const merges: SheetConfig['merges'] = [];
  for (const m of master.config.merges) {
    let intact = true;
    for (let c = m.c1; c <= m.c2; c++) if (!colMap.has(c)) intact = false;
    if (intact)
      merges.push({
        r1: m.r1,
        r2: m.r2,
        c1: colMap.get(m.c1)!,
        c2: colMap.get(m.c2)!,
      });
  }
  const freezeColumns = [...colMap.keys()].filter((i) => i < master.config.freezeColumns).length;

  const styleKeys = new Set(cells.map((c) => c.s).filter((s): s is string => !!s));
  const styles = Object.fromEntries(Object.entries(master.styles).filter(([k]) => styleKeys.has(k)));

  // Content the Admin changed in the master after this file was allotted (never reveals hidden cells).
  const rowIdx = new Map(master.rows.map((r, i) => [r.id, i]));
  const colIdx = new Map(master.columns.map((c, i) => [c.id, i]));
  const changed: { r: number; c: number }[] = [];
  for (const ch of await changesP) {
    const r = rowIdx.get(ch.rowId);
    const oldC = colIdx.get(ch.columnId);
    const newC = oldC === undefined ? undefined : colMap.get(oldC);
    if (r === undefined || oldC === undefined || newC === undefined) continue;
    if (!effectiveCellAccess(master.columns[oldC]!, master.rows[r]!, cellByPos.get(`${r}|${oldC}`)?.p ?? null).visible) continue;
    changed.push({ r, c: newC });
  }
  // The change colour needs migration 0008; until then the default colour is used.
  const [assignment] = await assignmentP;

  return {
    vendorWorkbookId: wb.id,
    masterSheetId,
    name: master.name,
    canEdit: can(user.role, 'vendorResponses:write') && EDITABLE_STATUSES.has(wb.status) && !wb.frozen,
    columns,
    rows,
    cells,
    styles,
    config: { merges, freezeRows: master.config.freezeRows, freezeColumns },
    changed,
    changeColour: resolveChangeColour(assignment?.changeColour),
    ...(master.extra ? { extra: true } : {}),
    // Pictures are part of the master worksheet; a picture that starts in a column hidden from this vendor is not sent.
    images: imagesForVendor(master.images ?? [], colMap, master.columns.length),
  };
}

// ================================================================== write
export async function saveVendorResponses(
  db: Database,
  user: SessionUser,
  vendorWorkbookId: string,
  masterSheetId: string,
  input: SaveVendorResponsesInput,
  meta: AuditMeta,
): Promise<{
  saved: number;
  unchanged: number;
  versions: { rowId: string; columnId: string; version: number }[];
}> {
  const wb = await loadAccessibleVendorWorkbook(db, user, vendorWorkbookId);
  if (!can(user.role, 'vendorResponses:write')) throw forbidden();
  if (wb.frozen) throw conflict('This workbook is frozen by the Admin. You can view it but not change it.');
  return writeVendorResponses(db, user, wb, masterSheetId, input, meta, false);
}

/**
 * The one place vendor-workbook cell values are written (vendor_responses of THIS vendor workbook only).
 * `asAdmin` lifts the vendor restrictions (locked / hidden cells, submitted status) for the Admin's own edits; type and
 * validation rules still apply, and everything is recorded in the change history with the Admin as author.
 */
export async function writeVendorResponses(
  db: Database,
  user: SessionUser,
  wb: typeof vendorWorkbooks.$inferSelect,
  masterSheetId: string,
  input: SaveVendorResponsesInput,
  meta: AuditMeta,
  asAdmin: boolean,
): Promise<{
  saved: number;
  unchanged: number;
  versions: { rowId: string; columnId: string; version: number }[];
}> {
  const vendorWorkbookId = wb.id;
  const vs = await requireVendorSheet(db, vendorWorkbookId, masterSheetId);

  return db.transaction(async (tx) => {
    // Lock the vendor workbook so a submission cannot interleave with edits.
    const [locked] = await tx.select().from(vendorWorkbooks).where(eq(vendorWorkbooks.id, wb.id)).for('update').limit(1);
    if (!locked) throw notFound();
    if (!asAdmin && !EDITABLE_STATUSES.has(locked.status)) throw conflict('This workbook has been submitted and can no longer be edited.');

    const rowIds = [...new Set(input.edits.map((e) => e.rowId))];
    const colIds = [...new Set(input.edits.map((e) => e.columnId))];
    const [rows, cols, masterCellRows, existing] = await Promise.all([
      tx
        .select()
        .from(masterRows)
        .where(and(eq(masterRows.sheetId, masterSheetId), isNull(masterRows.archivedAt), inArray(masterRows.id, rowIds))),
      tx
        .select()
        .from(masterColumns)
        .where(and(eq(masterColumns.sheetId, masterSheetId), isNull(masterColumns.archivedAt), inArray(masterColumns.id, colIds))),
      tx
        .select({
          rowId: masterCells.rowId,
          columnId: masterCells.columnId,
          settings: masterCells.settings,
        })
        .from(masterCells)
        .where(and(eq(masterCells.sheetId, masterSheetId), inArray(masterCells.rowId, rowIds), inArray(masterCells.columnId, colIds), sql`${masterCells.settings} <> '{}'::jsonb`)),
      tx
        .select({ masterRowId: vendorResponses.masterRowId, masterColumnId: vendorResponses.masterColumnId, value: vendorResponses.value, formula: vendorResponses.formula, version: vendorResponses.version })
        .from(vendorResponses)
        .where(and(eq(vendorResponses.vendorSheetId, vs.id), inArray(vendorResponses.masterRowId, rowIds), inArray(vendorResponses.masterColumnId, colIds))),
    ]);
    const rowById = new Map(rows.map((r) => [r.id, r]));
    const colById = new Map(cols.map((c) => [c.id, c]));
    const settingsByKey = new Map(masterCellRows.map((c) => [`${c.rowId}|${c.columnId}`, (c.settings ?? {}) as CellSettings]));
    const existingByKey = new Map(existing.map((e) => [`${e.masterRowId}|${e.masterColumnId}`, e]));

    const writes: (typeof vendorResponses.$inferInsert)[] = [];
    const history: (typeof cellChangeHistory.$inferInsert)[] = [];
    const versions: { rowId: string; columnId: string; version: number }[] = [];
    let unchanged = 0;
    const seen = new Set<string>();

    // Earlier rounds are locked for the vendor: only the newest vendor column on this worksheet can be written in.
    const sheetCols = asAdmin ? [] : await tx.select({ id: masterColumns.id, options: masterColumns.options, position: masterColumns.position }).from(masterColumns).where(and(eq(masterColumns.sheetId, masterSheetId), isNull(masterColumns.archivedAt)));
    const vendorCols = sheetCols.filter((c) => (c.options as { vendorComment?: boolean } | null)?.vendorComment === true && (forVendorsOf(c.options) === null || forVendorsOf(c.options)!.includes(wb.vendorId))).sort((a, b) => a.position - b.position);
    const lockedComment = new Set(vendorCols.slice(0, -1).map((c) => c.id));
    for (const [i, edit] of input.edits.entries()) {
      if (isHeadingEcho(edit.value)) continue; // the drawn column title is never saved as an answer
      const key = `${edit.rowId}|${edit.columnId}`;
      const at = `edits.${i}`;
      if (seen.has(key)) throw validationFailed([{ path: at, message: 'The same cell is listed twice' }]);
      seen.add(key);
      const row = rowById.get(edit.rowId);
      const col = colById.get(edit.columnId);
      // Unknown ids and ids of other sheets look identical: nothing is revealed.
      if (!row || !col) throw notFound('Cell not found');
      const settings = settingsByKey.get(key) ?? null;
      const docCol: DocColumn = {
        id: col.id,
        header: col.header,
        dataType: col.dataType,
        owner: col.owner,
        isRequired: col.isRequired,
        visibleToVendors: col.visibleToVendors,
        width: col.width,
        choices: (col.options as { choices?: string[] }).choices ?? [],
        defaultValue: null,
        currency: null,
        validation: ((col.options as { validation?: DocColumn['validation'] }).validation ?? null) as DocColumn['validation'],
      };
      const docRow: Pick<DocRow, 'isLocked' | 'vendorEditable' | 'isRequired'> = row;
      const access = effectiveCellAccess(docCol, docRow, settings);
      if (!asAdmin) {
        const only = forVendorsOf(col.options);
        if (only && !only.includes(wb.vendorId)) throw notFound('Cell not found'); // a column added for another vendor
        if (lockedComment.has(col.id)) throw forbidden('This column belongs to an earlier round and is locked.');
        if (!access.visible) throw notFound('Cell not found');
        if (!access.editable) throw forbidden('This cell is locked and cannot be edited.');
      }

      // ---- value rules: column type first, then the cell/column validation rule ------------------
      let value: CellScalar = edit.value === '' ? null : edit.value;
      if ((col.dataType === 'TEXT' || col.dataType === 'LONG_TEXT') && value !== null && typeof value !== 'string') {
        const asText = checkCellValue({ dataType: col.dataType }, String(value));
        if (!asText.ok) throw validationFailed([{ path: `${at}.value`, message: asText.message }]);
      } else {
        const check = checkCellValue({ dataType: col.dataType, choices: docCol.choices }, value);
        if (!check.ok) throw validationFailed([{ path: `${at}.value`, message: check.message }]);
        value = check.value;
      }
      const rule = effectiveValidation(docCol, settings);
      if (rule) {
        const message = checkValidationRule(rule, value);
        if (message) throw validationFailed([{ path: `${at}.value`, message }]);
      }

      const old = existingByKey.get(key);
      const currentVersion = old?.version ?? 0;
      if (edit.expectedVersion !== undefined && edit.expectedVersion !== currentVersion) {
        throw conflict('This cell was changed by someone else. Reload to see the latest value.', {
          rowId: edit.rowId,
          columnId: edit.columnId,
          currentVersion,
        });
      }
      const formula = edit.formula ?? null;
      if (old && (old.value ?? null) === value && (old.formula ?? null) === formula) {
        unchanged++;
        continue;
      }
      if (!old && value === null && !formula) {
        unchanged++;
        continue;
      }
      const version = currentVersion + 1;
      writes.push({
        vendorSheetId: vs.id,
        masterSheetId,
        masterRowId: row.id,
        masterColumnId: col.id,
        value,
        formula,
        version,
        updatedBy: user.id,
      });
      versions.push({ rowId: row.id, columnId: col.id, version });
      history.push({
        scope: 'VENDOR',
        masterWorkbookId: wb.masterWorkbookId,
        vendorWorkbookId: wb.id,
        sheetId: masterSheetId,
        rowId: row.id,
        columnId: col.id,
        oldValue: old?.value ?? null,
        newValue: value,
        oldFormula: old?.formula ?? null,
        newFormula: formula,
        cellVersion: version,
        source: 'UI',
        changedBy: user.id,
        changedByRole: user.role,
      });
    }

    const now = new Date();
    for (let i = 0; i < writes.length; i += 500) {
      await tx
        .insert(vendorResponses)
        .values(writes.slice(i, i + 500))
        .onConflictDoUpdate({
          target: [vendorResponses.vendorSheetId, vendorResponses.masterRowId, vendorResponses.masterColumnId],
          set: {
            value: sql`excluded.value`,
            formula: sql`excluded.formula`,
            version: sql`${vendorResponses.version} + 1`,
            updatedBy: user.id,
            updatedAt: now,
          },
        });
    }
    for (let i = 0; i < history.length; i += 500) await tx.insert(cellChangeHistory).values(history.slice(i, i + 500));
    if (writes.length) {
      await tx
        .update(vendorWorkbooks)
        .set({
          lastActivityAt: now,
          updatedAt: now,
          ...(!asAdmin && locked.status === 'NOT_STARTED' ? { status: 'IN_PROGRESS' as const } : {}),
        })
        .where(eq(vendorWorkbooks.id, wb.id));
      await recordActivity(tx as unknown as Database, {
        actorUserId: user.id,
        actorRole: user.role,
        ...meta,
        action: asAdmin ? 'vendor_responses.admin_saved' : 'vendor_responses.saved',
        entityType: 'vendor_workbook',
        entityId: wb.id,
        masterWorkbookId: wb.masterWorkbookId,
        vendorId: wb.vendorId,
        vendorWorkbookId: wb.id,
        metadata: { masterSheetId, cells: writes.length },
      });
    }
    return { saved: writes.length, unchanged, versions };
  });
}

// ================================================================== submit
export interface MissingRequiredCell {
  masterSheetId: string;
  sheetName: string;
  rowId: string;
  columnId: string;
  /** 1-based position, as the vendor sees it. */
  row: number;
  column: number;
}

/** Lists required cells that are still empty (a default value counts as filled). */
export async function findMissingRequired(db: Database, user: SessionUser, vendorWorkbookId: string): Promise<MissingRequiredCell[]> {
  const sheets = await listSheetsFor(db, vendorWorkbookId);
  const missing: MissingRequiredCell[] = [];
  for (const sheet of sheets) {
    const doc = await getVendorSheetDocument(db, user, vendorWorkbookId, sheet.id);
    const byPos = new Map(doc.cells.map((c) => [`${c.r}|${c.c}`, c]));
    doc.rows.forEach((row, r) => {
      doc.columns.forEach((col, c) => {
        const cell = byPos.get(`${r}|${c}`);
        const access = effectiveCellAccess(col, row, cell?.p ?? null);
        if (access.editable && access.required && isEmptyValue(cell?.v)) {
          missing.push({
            masterSheetId: sheet.id,
            sheetName: sheet.name,
            rowId: row.id,
            columnId: col.id,
            row: r + 1,
            column: c + 1,
          });
        }
      });
    });
  }
  return missing;
}

export async function submitVendorWorkbook(db: Database, user: SessionUser, vendorWorkbookId: string, meta: AuditMeta) {
  const wb = await loadAccessibleVendorWorkbook(db, user, vendorWorkbookId);
  if (!can(user.role, 'vendorWorkbooks:submit')) throw forbidden();
  if (wb.frozen) throw conflict('This workbook is frozen by the Admin. You can view it but not submit it.');
  if (!EDITABLE_STATUSES.has(wb.status)) throw conflict('This workbook has already been submitted.');
  const missing = await findMissingRequired(db, user, vendorWorkbookId);
  if (missing.length) {
    throw conflict(`${missing.length} required cell(s) are still empty.`, {
      missing: missing.slice(0, 200),
      missingCount: missing.length,
    });
  }
  return createSubmission(db, user, wb, meta, 'vendor_workbook.submitted');
}

/**
 * The Admin records a submission for a vendor who returned the Excel file by e-mail, so the normal review (approve / request
 * changes) can follow. Required cells are not checked: the Admin has seen the returned file. Audited as such.
 */
export async function submitVendorWorkbookByAdmin(db: Database, admin: SessionUser, vendorWorkbookId: string, meta: AuditMeta, filledOn?: Date) {
  const wb = await loadAccessibleVendorWorkbook(db, admin, vendorWorkbookId);
  if (admin.role !== 'ADMIN') throw forbidden();
  if (!EDITABLE_STATUSES.has(wb.status)) throw conflict('This workbook has already been submitted.');
  return createSubmission(db, admin, wb, meta, 'vendor_workbook.submitted_by_admin', filledOn);
}

async function createSubmission(db: Database, user: SessionUser, wb: { id: string; masterWorkbookId: string; vendorId: string }, meta: AuditMeta, action: string, submittedAt?: Date) {
  const result = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(vendorWorkbooks).where(eq(vendorWorkbooks.id, wb.id)).for('update').limit(1);
    if (!locked || !EDITABLE_STATUSES.has(locked.status)) throw conflict('This workbook has already been submitted.');
    const [last] = await tx
      .select({ max: sql<number | null>`max(${submissions.roundNumber})` })
      .from(submissions)
      .where(eq(submissions.vendorWorkbookId, wb.id));
    const roundNumber = (last?.max ?? 0) + 1;
    await tx.insert(submissions).values({
      vendorWorkbookId: wb.id,
      roundNumber,
      status: 'SUBMITTED',
      syncedVersion: locked.syncedVersion,
      submittedBy: user.id,
      ...(submittedAt ? { submittedAt } : {}),
    });
    await tx
      .update(vendorWorkbooks)
      .set({
        status: 'SUBMITTED',
        updatedAt: new Date(),
        lastActivityAt: new Date(),
      })
      .where(eq(vendorWorkbooks.id, wb.id));
    await recordActivity(tx as unknown as Database, {
      actorUserId: user.id,
      actorRole: user.role,
      ...meta,
      action,
      entityType: 'vendor_workbook',
      entityId: wb.id,
      masterWorkbookId: wb.masterWorkbookId,
      metadata: { roundNumber },
    });
    return { status: 'SUBMITTED' as const, roundNumber };
  });
  // The Admin's column is ready before the Admin opens the file (added once; never blocks the submission).
  try {
    await ensureReviewColumn(db, user, wb.masterWorkbookId, meta, 'admin', result.roundNumber > 1 ? 'after-other' : 'missing', wb.vendorId);
  } catch {
    /* the Admin can still add the column with the button */
  }
  return result;
}
