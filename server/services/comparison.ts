import { isHeadingEcho } from '../../shared/heading-echo.js';
import { stampText } from '../../shared/stamp.js';
import { getSettings } from './settings.js';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { isPointClosed } from '../../shared/compare-status.js';
import type { CellScalar } from '../../shared/cell-values.js';
import type {
  CompareValue,
  Comparison,
  ComparisonGridCell,
  ComparisonGridSheet,
  ComparisonLine,
  ComparisonOverviewRow,
  ComparisonVendor,
  ExportLogInput,
  LineDiff,
} from '../../shared/schemas/comparison.js';
import { effectiveCellAccess } from '../../shared/sheet-document.js';
import type { Database } from '../db/client.js';
import {
  cellChangeHistory,
  masterSheets,
  masterWorkbooks,
  procurementCategories,
  submissions,
  vendorAssignments,
  vendorResponses,
  vendorSheets,
  vendorWorkbooks,
  vendors,
} from '../db/schema/index.js';
import { notFound } from '../http/errors.js';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { recordActivity } from './audit.js';
import type { AuditMeta } from './admin.js';
import { firstPublishedAt, netChangesSince } from './master-changes.js';
import { getSheetDocument } from './sheet-document.js';

/*
 * Phase 7: read-only comparison of vendor answers for ONE master workbook.
 *
 * Correctness rules:
 *  - Vendors come only from ACTIVE assignments of this master (vendor_assignments -> vendor_workbooks).
 *  - Each vendor's answers are read through that vendor's own vendor_sheets (workbook + master sheet), never by
 *    master row/column alone, so one vendor's data can never appear under another vendor.
 *  - Which fields are comparable is decided by the MASTER's permissions (effectiveCellAccess): visible and vendor-editable.
 *  - Nothing here writes anything.
 */

export const MAX_COMPARISON_LINES = 5000;
/** The grid carries this many filled cells per vendor and row (from the right); the Admin picks how many to show (1-5). */
export const GRID_MAX_CELLS = 5;
const isEmpty = (v: CellScalar | undefined) => v === null || v === undefined || v === '';

export async function comparisonOverview(db: Database, filter: { categoryId?: string | undefined; vendorId?: string | undefined; departmentId?: string | null | undefined }): Promise<ComparisonOverviewRow[]> {
  const conds = [sql`${masterWorkbooks.status} <> 'ARCHIVED'`, eq(vendorAssignments.status, 'ACTIVE')];
  if (filter.categoryId) conds.push(eq(masterWorkbooks.categoryId, filter.categoryId));
  if (filter.departmentId) conds.push(eq(procurementCategories.departmentId, filter.departmentId));
  const rows = await db
    .select({
      id: masterWorkbooks.id,
      name: masterWorkbooks.name,
      code: masterWorkbooks.code,
      status: masterWorkbooks.status,
      categoryId: procurementCategories.id,
      categoryCode: procurementCategories.code,
      categoryName: procurementCategories.name,
      vendorId: vendorAssignments.vendorId,
      wbStatus: vendorWorkbooks.status,
      wbId: vendorWorkbooks.id,
      vendorCode: vendors.code,
      vendorName: vendors.name,
    })
    .from(vendorAssignments)
    .innerJoin(vendors, eq(vendors.id, vendorAssignments.vendorId))
    .innerJoin(masterWorkbooks, eq(masterWorkbooks.id, vendorAssignments.masterWorkbookId))
    .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
    .innerJoin(vendorWorkbooks, eq(vendorWorkbooks.assignmentId, vendorAssignments.id))
    .where(and(...conds))
    .limit(20000);
  const byMaster = new Map<string, { row: ComparisonOverviewRow; vendors: Set<string> }>();
  for (const r of rows) {
    let e = byMaster.get(r.id);
    if (!e) {
      e = {
        row: { masterWorkbookId: r.id, name: r.name, code: r.code, status: r.status, categoryId: r.categoryId, categoryCode: r.categoryCode, categoryName: r.categoryName, vendorCount: 0, notStarted: 0, inProgress: 0, submitted: 0, accepted: 0, reopened: 0, vendors: [] },
        vendors: new Set(),
      };
      byMaster.set(r.id, e);
    }
    e.vendors.add(r.vendorId);
    e.row.vendorCount = e.vendors.size;
    e.row.vendors.push({ vendorId: r.vendorId, vendorWorkbookId: r.wbId, code: r.vendorCode, name: r.vendorName, status: r.wbStatus });
    if (r.wbStatus === 'NOT_STARTED') e.row.notStarted++;
    else if (r.wbStatus === 'IN_PROGRESS') e.row.inProgress++;
    else if (r.wbStatus === 'SUBMITTED') e.row.submitted++;
    else if (r.wbStatus === 'ACCEPTED') e.row.accepted++;
    else if (r.wbStatus === 'REOPENED') e.row.reopened++;
  }
  // The vendor filter keeps only workbooks this vendor is assigned to (the counts stay those of the whole workbook).
  let list = [...byMaster.values()];
  if (filter.vendorId) {
    const vid = filter.vendorId;
    const keep = new Set(rows.filter((r) => r.vendorId === vid).map((r) => r.id));
    list = list.filter((e) => keep.has(e.row.masterWorkbookId));
  }
  return list.map((e) => e.row).sort((a, b) => a.categoryName.localeCompare(b.categoryName) || a.name.localeCompare(b.name));
}

const normalise = (v: CompareValue): string => (typeof v === 'string' ? v.trim().toLowerCase() : String(v));

function classify(values: CompareValue[]): LineDiff {
  const filled = values.filter((v) => !isEmpty(v));
  if (filled.length === 0) return 'empty';
  const distinct = new Set(filled.map(normalise));
  if (distinct.size > 1) return 'different';
  return filled.length < values.length ? 'partial' : 'same';
}

export async function compareWorkbook(db: Database, masterId: string, opts: { vendorIds?: string[] | undefined; sheetId?: string | undefined }): Promise<Comparison> {
  const [master] = await db
    .select({
      id: masterWorkbooks.id,
      name: masterWorkbooks.name,
      code: masterWorkbooks.code,
      status: masterWorkbooks.status,
      categoryCode: procurementCategories.code,
      categoryName: procurementCategories.name,
    })
    .from(masterWorkbooks)
    .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
    .where(eq(masterWorkbooks.id, masterId))
    .limit(1);
  if (!master) throw notFound('Workbook not found');

  const sheetRows = await db
    .select({ id: masterSheets.id, name: masterSheets.name })
    .from(masterSheets)
    .where(and(eq(masterSheets.masterWorkbookId, masterId), isNull(masterSheets.archivedAt), isNull(masterSheets.extraForVendorWorkbookId)))
    .orderBy(asc(masterSheets.position), asc(masterSheets.createdAt));
  const sheets = opts.sheetId ? sheetRows.filter((s) => s.id === opts.sheetId) : sheetRows;
  if (opts.sheetId && !sheets.length) throw notFound('Worksheet not found in this workbook');

  // Every ACTIVE assignment of THIS master, with that vendor's own workbook.
  const assignedRows = await db
    .select({
      vendorId: vendors.id,
      vendorCode: vendors.code,
      vendorName: vendors.name,
      vendorWorkbookId: vendorWorkbooks.id,
      workbookCode: vendorWorkbooks.code,
      status: vendorWorkbooks.status,
      lastActivityAt: vendorWorkbooks.lastActivityAt,
      createdAt: vendorWorkbooks.createdAt,
    })
    .from(vendorAssignments)
    .innerJoin(vendors, eq(vendors.id, vendorAssignments.vendorId))
    .innerJoin(vendorWorkbooks, and(eq(vendorWorkbooks.assignmentId, vendorAssignments.id), eq(vendorWorkbooks.masterWorkbookId, masterId)))
    .where(and(eq(vendorAssignments.masterWorkbookId, masterId), eq(vendorAssignments.status, 'ACTIVE')))
    .orderBy(asc(vendors.code));
  const assigned = assignedRows.map((r) => ({ vendorId: r.vendorId, code: r.vendorCode, name: r.vendorName }));
  const picked = opts.vendorIds?.length ? assignedRows.filter((r) => opts.vendorIds!.includes(r.vendorId)) : assignedRows;

  const wbIds = picked.map((r) => r.vendorWorkbookId);
  const latest = new Map<string, ComparisonVendor['submission']>();
  const sheetIdByWbSheet = new Map<string, string>(); // `${vendorWorkbookId}|${masterSheetId}` -> vendor_sheet id
  const submitTimes = new Map<string, { made: number; shown: number }[]>(); // vendor workbook -> submissions (made = when it happened, shown = the date it shows), oldest first
  const reviewTimes = new Map<string, number[]>(); // vendor workbook -> times the Admin approved / asked for changes, oldest first
  const responsesBySheet = new Map<string, Map<string, { value: CellScalar; version: number; at: number }>>(); // vendor_sheet id -> `${row}|${col}`
  if (wbIds.length) {
    const subs = await db.select().from(submissions).where(inArray(submissions.vendorWorkbookId, wbIds)).orderBy(desc(submissions.roundNumber));
    for (const s of [...subs].reverse()) submitTimes.set(s.vendorWorkbookId, [...(submitTimes.get(s.vendorWorkbookId) ?? []), { made: s.createdAt.getTime(), shown: s.submittedAt.getTime() }]);
    for (const s of [...subs].reverse()) {
      const at = (s.reopenedAt ?? s.reviewedAt)?.getTime();
      if (at !== undefined) reviewTimes.set(s.vendorWorkbookId, [...(reviewTimes.get(s.vendorWorkbookId) ?? []), at]);
    }
    for (const s of subs) if (!latest.has(s.vendorWorkbookId)) latest.set(s.vendorWorkbookId, { round: s.roundNumber, status: s.status, submittedAt: s.submittedAt.toISOString() });
    const vsRows = await db
      .select({ id: vendorSheets.id, vendorWorkbookId: vendorSheets.vendorWorkbookId, masterSheetId: vendorSheets.masterSheetId })
      .from(vendorSheets)
      .where(and(inArray(vendorSheets.vendorWorkbookId, wbIds), eq(vendorSheets.masterWorkbookId, masterId), isNull(vendorSheets.archivedAt)));
    for (const v of vsRows) sheetIdByWbSheet.set(`${v.vendorWorkbookId}|${v.masterSheetId}`, v.id);
    if (vsRows.length) {
      const resp = await db.select().from(vendorResponses).where(inArray(vendorResponses.vendorSheetId, vsRows.map((v) => v.id)));
      for (const r of resp) {
        if (isHeadingEcho(r.value)) continue; // a column title saved as an answer by an older version
        let m = responsesBySheet.get(r.vendorSheetId);
        if (!m) responsesBySheet.set(r.vendorSheetId, (m = new Map()));
        m.set(`${r.masterRowId}|${r.masterColumnId}`, { value: r.value as CellScalar, version: r.version, at: r.updatedAt.getTime() });
      }
    }
  }

  // What changed, and who wrote the last value of each cell (to colour the last cell and to tell Admin-written "Point closed").
  const baseline = new Map<string, Date>(); // vendorWorkbookId -> start of "new" content
  for (const p of picked) baseline.set(p.vendorWorkbookId, p.createdAt);
  for (const s of await (wbIds.length ? db.select().from(submissions).where(inArray(submissions.vendorWorkbookId, wbIds)) : Promise.resolve([]))) {
    for (const d of [s.reviewedAt, s.reopenedAt]) if (d && d > (baseline.get(s.vendorWorkbookId) ?? new Date(0))) baseline.set(s.vendorWorkbookId, d);
  }
  const lastBy = new Map<string, { vendor: boolean; at: Date }>(); // `${wb}|${row}|${col}`
  if (wbIds.length) {
    const hist = await db
      .select({ wb: cellChangeHistory.vendorWorkbookId, row: cellChangeHistory.rowId, col: cellChangeHistory.columnId, role: cellChangeHistory.changedByRole, at: cellChangeHistory.createdAt })
      .from(cellChangeHistory)
      .where(and(eq(cellChangeHistory.scope, 'VENDOR'), inArray(cellChangeHistory.vendorWorkbookId, wbIds)))
      .orderBy(asc(cellChangeHistory.createdAt), asc(cellChangeHistory.id));
    for (const h of hist) if (h.wb) lastBy.set(`${h.wb}|${h.row}|${h.col}`, { vendor: h.role !== 'ADMIN', at: h.at });
  }
  const masterChangedByWb = new Map<string, Set<string>>(); // master edits after each vendor's allotment
  for (const p of picked) masterChangedByWb.set(p.vendorWorkbookId, new Set((await netChangesSince(db, masterId, p.createdAt)).map((c) => `${c.sheetId}|${c.rowId}|${c.columnId}`)));
  const firstPub = await firstPublishedAt(db, masterId);
  const masterChanged = firstPub ? new Set((await netChangesSince(db, masterId, firstPub)).map((c) => `${c.sheetId}|${c.rowId}|${c.columnId}`)) : new Set<string>();
  const rowStats = picked.map(() => ({ total: 0, closed: 0 }));

  const stats = picked.map(() => ({ input: 0, filled: 0, required: 0, requiredFilled: 0 }));
  const lines: ComparisonLine[] = [];
  const grid: ComparisonGridSheet[] = [];
  let truncated = false;
  const settings = await getSettings(db);
  for (const sheet of sheets) {
    const doc = await getSheetDocument(db, sheet.id);
    const cellByPos = new Map(doc.cells.map((c) => [`${c.r}|${c.c}`, c]));
    // Excel-style view: frozen identifier columns of the master + the last 3 filled cells of each vendor's row.
    const reviewCol = doc.columns.findLast((c) => c.adminReview); // the latest Admin column (any number can be added)
    const commentCol = doc.columns.findLast((c) => c.vendorComment);
    // An added column can belong to one vendor only (`forVendors`); every other vendor does not see it.
    const applies = (col: { forVendors?: string[] }, p: { vendorId: string }) => !col.forVendors || col.forVendors.includes(p.vendorId);
    // A vendor column's date is the day (and time) that vendor SUBMITTED what they wrote in it, or the first submission after the column was added.
    const vendorDate = (col: (typeof doc.columns)[number], p: (typeof picked)[number]): string => {
      const vsId = sheetIdByWbSheet.get(`${p.vendorWorkbookId}|${sheet.id}`);
      let work = 0;
      for (const [k, v] of vsId ? (responsesBySheet.get(vsId) ?? new Map()) : []) if (k.endsWith(`|${col.id}`)) work = Math.max(work, v.at);
      const added = col.addedAt ? new Date(col.addedAt).getTime() : col.changedAt ? new Date(col.changedAt).getTime() : 0;
      const from = Math.max(work, added);
      const subs = submitTimes.get(p.vendorWorkbookId) ?? [];
      // Written but not yet submitted: the date is when it was written, so it shows straight away.
      const at = subs.find((x) => x.made >= from)?.shown ?? (work > 0 && work >= added ? work : subs.find((x) => x.made >= added)?.shown);
      return at === undefined ? '' : stampText(new Date(at), settings);
    };
    // An Admin column's date is when the Admin approved / asked for changes on that vendor's submission (empty until then).
    const adminDate = (col: (typeof doc.columns)[number], p: (typeof picked)[number]): string => {
      const from = col.addedAt ? new Date(col.addedAt).getTime() : col.changedAt ? new Date(col.changedAt).getTime() : 0;
      const vsId = sheetIdByWbSheet.get(`${p.vendorWorkbookId}|${sheet.id}`);
      let work = 0;
      for (const [k, v] of vsId ? (responsesBySheet.get(vsId) ?? new Map()) : []) if (k.endsWith(`|${col.id}`)) work = Math.max(work, v.at);
      const times = reviewTimes.get(p.vendorWorkbookId) ?? [];
      // The decision that followed what was written; before any decision, when it was last written.
      const at = times.find((t) => t >= Math.max(work, from)) ?? (work > 0 && work >= from ? work : times.find((t) => t >= from));
      return at === undefined ? '' : stampText(new Date(at), settings);
    };
    const commentDates = picked.map((p) => (commentCol ? vendorDate(commentCol, p) : ''));
    const reviewDates = picked.map((p) => (reviewCol ? adminDate(reviewCol, p) : ''));
    const addedCols = doc.columns.filter((c) => c.adminReview || c.vendorComment);
    const addedMeta = addedCols.map((c) => ({ columnId: c.id, kind: (c.adminReview ? 'admin' : 'vendor') as 'admin' | 'vendor', header: c.header, forVendors: c.forVendors ?? null, dates: picked.map((p) => (!applies(c, p) ? '' : c.adminReview ? adminDate(c, p) : vendorDate(c, p))) }));
    // The latest Admin column that applies to each vendor decides whether its rows are closed.
    const reviewColOf = picked.map((p) => doc.columns.findLast((c) => c.adminReview && applies(c, p)));
    const frozenFallback = doc.config.freezeColumns <= 0;
    const frozenCount = Math.min(doc.columns.length, frozenFallback ? 1 : doc.config.freezeColumns);
    const gridSheet: ComparisonGridSheet = { sheetId: sheet.id, sheetName: sheet.name, frozenHeaders: doc.columns.slice(0, frozenCount).map((c, i) => c.header || `Column ${i + 1}`), frozenFallback, review: reviewCol ? { columnId: reviewCol.id, header: reviewCol.header, dates: reviewDates } : null, added: addedMeta, comment: commentCol ? { columnId: commentCol.id, header: commentCol.header, dates: commentDates } : null, styles: {}, frozenWidths: doc.columns.slice(0, frozenCount).map((c) => c.width), rows: [], truncated: false };
    const useStyle = (key: string | null | undefined): string | null => {
      if (!key || !doc.styles[key]) return null;
      gridSheet.styles![key] = doc.styles[key] as Record<string, unknown>;
      return key;
    };
    for (let r = 0; r < doc.rows.length; r++) {
      const row = doc.rows[r]!;
      const frozen: CompareValue[] = [];
      const frozenStyles: (string | null)[] = [];
      const frozenChanged: boolean[] = [];
      for (let c = 0; c < frozenCount; c++) {
        const m = cellByPos.get(`${r}|${c}`);
        const v = m?.v as CompareValue | undefined;
        frozen.push(v === undefined || isEmpty(v as CellScalar) ? null : v);
        frozenStyles.push(useStyle(m?.s));
        frozenChanged.push(masterChanged.has(`${sheet.id}|${row.id}|${doc.columns[c]!.id}`));
      }
      // A row needs closing when the vendor has at least one field to fill in it.
      let needsClosing = false;
      for (let c = 0; c < doc.columns.length && !needsClosing; c++) {
        const access = effectiveCellAccess(doc.columns[c]!, row, cellByPos.get(`${r}|${c}`)?.p ?? null);
        if (access.visible && access.editable) needsClosing = true;
      }
      const perVendor = picked.map((p) => {
        const vsId = sheetIdByWbSheet.get(`${p.vendorWorkbookId}|${sheet.id}`);
        const since = baseline.get(p.vendorWorkbookId)!;
        const found: ComparisonGridCell[] = [];
        for (let c = doc.columns.length - 1; c >= frozenCount && found.length < GRID_MAX_CELLS; c--) {
          const col = doc.columns[c]!;
          if (col.adminReview || col.vendorComment) continue; // shown as their own cells
          const m = cellByPos.get(`${r}|${c}`);
          const access = effectiveCellAccess(col, row, m?.p ?? null);
          if (!access.visible) continue;
          const resp = vsId ? responsesBySheet.get(vsId)?.get(`${row.id}|${col.id}`) : undefined;
          const value = (access.editable ? (resp ? resp.value : (m?.p?.defaultValue ?? col.defaultValue ?? m?.v ?? null)) : (m?.v ?? null)) as CompareValue;
          if (isEmpty(value as CellScalar)) continue;
          const hist = lastBy.get(`${p.vendorWorkbookId}|${row.id}|${col.id}`);
          const fromVendor = !!resp && !!hist?.vendor;
          const cell: ComparisonGridCell = { v: value, header: col.header || `Column ${c + 1}`, s: useStyle(m?.s), byAdmin: !fromVendor, columnId: col.id, ver: resp?.version ?? 0, editable: access.editable };
          if (masterChangedByWb.get(p.vendorWorkbookId)?.has(`${sheet.id}|${row.id}|${col.id}`)) cell.changed = true;
          if (access.editable && hist && hist.at > since) cell.edited = true;
          found.push(cell);
        }
        return found.reverse();
      });
      const reviews = picked.map((p, vi) => {
        const rc = reviewColOf[vi];
        if (!rc) return null;
        const vsId = sheetIdByWbSheet.get(`${p.vendorWorkbookId}|${sheet.id}`);
        const resp = vsId ? responsesBySheet.get(vsId)?.get(`${row.id}|${rc.id}`) : undefined;
        return { v: (resp && !isEmpty(resp.value) ? resp.value : null) as CompareValue, ver: resp?.version ?? 0 };
      });
      const comments = picked.map((p) => {
        if (!commentCol) return null;
        const vsId = sheetIdByWbSheet.get(`${p.vendorWorkbookId}|${sheet.id}`);
        const resp = vsId ? responsesBySheet.get(vsId)?.get(`${row.id}|${commentCol.id}`) : undefined;
        return (resp && !isEmpty(resp.value) ? resp.value : null) as CompareValue;
      });
      // The heading rows (the frozen top rows, where the column titles and their dates sit) are not points to close.
      if (needsClosing && r >= doc.config.freezeRows) {
        perVendor.forEach((cells, vi) => {
          rowStats[vi]!.total++;
          // With an Admin review column, the row is complete when the Admin wrote "Point closed" there.
          if (reviewColOf[vi]) {
            if (isPointClosed(reviews[vi]!.v)) rowStats[vi]!.closed++;
            return;
          }
          const last = cells[cells.length - 1];
          if (last && isPointClosed(last.v) && last.byAdmin) rowStats[vi]!.closed++;
        });
      }
      // Every added column, vendor by vendor: addedValues[column][vendor] (null where the column does not apply to that vendor).
      const addedValues = addedCols.map((col) =>
        picked.map((p) => {
          if (!applies(col, p)) return null;
          const vsId = sheetIdByWbSheet.get(`${p.vendorWorkbookId}|${sheet.id}`);
          const resp = vsId ? responsesBySheet.get(vsId)?.get(`${row.id}|${col.id}`) : undefined;
          return { v: (resp && !isEmpty(resp.value) ? resp.value : null) as CompareValue, ver: resp?.version ?? 0 };
        }),
      );
      if (frozen.every((v) => v === null) && perVendor.every((x) => x.length === 0) && !addedValues.some((c) => c.some((x) => x && x.v !== null))) continue; // nothing in this row
      if (gridSheet.rows.length >= MAX_COMPARISON_LINES) {
        gridSheet.truncated = true;
        continue;
      }
      gridSheet.rows.push({ rowId: row.id, frozen, frozenStyles, frozenChanged, vendors: perVendor, ...(reviewCol ? { reviews } : {}), ...(commentCol ? { comments } : {}), ...(addedCols.length ? { added: addedValues } : {}) });
    }
    grid.push(gridSheet);
    for (let r = 0; r < doc.rows.length; r++) {
      const row = doc.rows[r]!;
      // Master-owned values of this row identify the line (item, specification ...).
      const context: ComparisonLine['context'] = [];
      for (let c = 0; c < doc.columns.length && context.length < 3; c++) {
        const col = doc.columns[c]!;
        const m = cellByPos.get(`${r}|${c}`);
        const access = effectiveCellAccess(col, row, m?.p ?? null);
        if (access.visible && !access.editable && !isEmpty(m?.v as CellScalar)) context.push({ header: col.header || `Column ${c + 1}`, value: m!.v as CompareValue });
      }
      for (let c = 0; c < doc.columns.length; c++) {
        const col = doc.columns[c]!;
        if (col.adminReview || col.vendorComment) continue; // the added Admin / vendor columns are comments, not fields to compare
        const m = cellByPos.get(`${r}|${c}`);
        const settings = m?.p ?? null;
        const access = effectiveCellAccess(col, row, settings);
        if (!access.visible || !access.editable) continue;
        const fallback = settings?.defaultValue ?? col.defaultValue ?? m?.v ?? null;
        const values: CompareValue[] = picked.map((p, i) => {
          const vsId = sheetIdByWbSheet.get(`${p.vendorWorkbookId}|${sheet.id}`);
          const resp = vsId ? responsesBySheet.get(vsId)?.get(`${row.id}|${col.id}`) : undefined;
          const value = (resp ? resp.value : fallback) as CompareValue;
          const s = stats[i]!;
          s.input++;
          if (!isEmpty(value)) s.filled++;
          if (access.required) {
            s.required++;
            if (!isEmpty(value)) s.requiredFilled++;
          }
          return isEmpty(value) ? null : value;
        });
        if (lines.length >= MAX_COMPARISON_LINES) {
          truncated = true;
          continue;
        }
        const nums = values.map((v, i) => ({ v: typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null, i })).filter((x): x is { v: number; i: number } => x.v !== null);
        const numeric = col.dataType === 'NUMBER' || col.dataType === 'CURRENCY';
        const diff = classify(values);
        let lowest: number[] = [];
        let highest: number[] = [];
        if (numeric && nums.length >= 2 && new Set(nums.map((n) => n.v)).size > 1) {
          const min = Math.min(...nums.map((n) => n.v));
          const max = Math.max(...nums.map((n) => n.v));
          lowest = nums.filter((n) => n.v === min).map((n) => n.i);
          highest = nums.filter((n) => n.v === max).map((n) => n.i);
        }
        lines.push({ sheetId: sheet.id, sheetName: sheet.name, rowId: row.id, columnId: col.id, row: r + 1, field: col.header || `Column ${c + 1}`, dataType: col.dataType, required: access.required, context, values, diff, lowest, highest });
      }
    }
  }

  const vendorsOut: ComparisonVendor[] = picked.map((p, i) => {
    const s = stats[i]!;
    return {
      vendorWorkbookId: p.vendorWorkbookId,
      vendorId: p.vendorId,
      vendorCode: p.vendorCode,
      vendorName: p.vendorName,
      workbookCode: p.workbookCode,
      fileName: `${p.workbookCode}.xlsx`,
      status: p.status,
      submission: latest.get(p.vendorWorkbookId) ?? null,
      lastActivityAt: p.lastActivityAt?.toISOString() ?? null,
      inputCells: s.input,
      filledCells: s.filled,
      completionPct: s.input ? Math.round((s.filled / s.input) * 100) : 0,
      requiredCells: s.required,
      requiredFilled: s.requiredFilled,
      pendingRequired: s.required - s.requiredFilled,
      rowsTotal: rowStats[i]!.total,
      rowsClosed: rowStats[i]!.closed,
    };
  });
  const totals = { lines: lines.length, different: 0, partial: 0, same: 0, empty: 0 };
  for (const l of lines) totals[l.diff]++;
  return { master, sheets: sheetRows, assigned, vendors: vendorsOut, lines, grid, totals, truncated };
}

/** Phase 8: writes an audit entry whenever the Admin downloads an Excel / PDF export. Nothing else changes. */
export async function recordExport(db: Database, actor: SessionUser, meta: AuditMeta, input: ExportLogInput): Promise<void> {
  let masterWorkbookId: string;
  let vendorWorkbookId: string | null = null;
  let vendorId: string | null = null;
  if (input.kind === 'vendor_workbook') {
    const [w] = await db.select({ id: vendorWorkbooks.id, master: vendorWorkbooks.masterWorkbookId, vendor: vendorWorkbooks.vendorId }).from(vendorWorkbooks).where(eq(vendorWorkbooks.id, input.id)).limit(1);
    if (!w) throw notFound('Workbook not found');
    vendorWorkbookId = w.id;
    masterWorkbookId = w.master;
    vendorId = w.vendor;
  } else {
    const [m] = await db.select({ id: masterWorkbooks.id }).from(masterWorkbooks).where(eq(masterWorkbooks.id, input.id)).limit(1);
    if (!m) throw notFound('Workbook not found');
    masterWorkbookId = m.id;
  }
  await recordActivity(db, {
    actorUserId: actor.id,
    actorRole: actor.role,
    ...meta,
    action: `export.${input.kind}`,
    entityType: input.kind === 'vendor_workbook' ? 'vendor_workbook' : 'master_workbook',
    entityId: input.id,
    masterWorkbookId,
    vendorWorkbookId,
    vendorId,
    metadata: { format: input.format, ...(input.fileName ? { fileName: input.fileName } : {}) },
  });
}
