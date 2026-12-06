import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { CellScalar } from '../../shared/cell-values.js';
import type {
  CompareValue,
  Comparison,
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

export async function comparisonOverview(db: Database, filter: { categoryId?: string | undefined; vendorId?: string | undefined }): Promise<ComparisonOverviewRow[]> {
  const conds = [sql`${masterWorkbooks.status} <> 'ARCHIVED'`, eq(vendorAssignments.status, 'ACTIVE')];
  if (filter.categoryId) conds.push(eq(masterWorkbooks.categoryId, filter.categoryId));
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
    .where(and(eq(masterSheets.masterWorkbookId, masterId), isNull(masterSheets.archivedAt)))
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
  const responsesBySheet = new Map<string, Map<string, { value: CellScalar }>>(); // vendor_sheet id -> `${row}|${col}`
  if (wbIds.length) {
    const subs = await db.select().from(submissions).where(inArray(submissions.vendorWorkbookId, wbIds)).orderBy(desc(submissions.roundNumber));
    for (const s of subs) if (!latest.has(s.vendorWorkbookId)) latest.set(s.vendorWorkbookId, { round: s.roundNumber, status: s.status, submittedAt: s.submittedAt.toISOString() });
    const vsRows = await db
      .select({ id: vendorSheets.id, vendorWorkbookId: vendorSheets.vendorWorkbookId, masterSheetId: vendorSheets.masterSheetId })
      .from(vendorSheets)
      .where(and(inArray(vendorSheets.vendorWorkbookId, wbIds), eq(vendorSheets.masterWorkbookId, masterId), isNull(vendorSheets.archivedAt)));
    for (const v of vsRows) sheetIdByWbSheet.set(`${v.vendorWorkbookId}|${v.masterSheetId}`, v.id);
    if (vsRows.length) {
      const resp = await db.select().from(vendorResponses).where(inArray(vendorResponses.vendorSheetId, vsRows.map((v) => v.id)));
      for (const r of resp) {
        let m = responsesBySheet.get(r.vendorSheetId);
        if (!m) responsesBySheet.set(r.vendorSheetId, (m = new Map()));
        m.set(`${r.masterRowId}|${r.masterColumnId}`, { value: r.value as CellScalar });
      }
    }
  }

  const stats = picked.map(() => ({ input: 0, filled: 0, required: 0, requiredFilled: 0 }));
  const lines: ComparisonLine[] = [];
  const grid: ComparisonGridSheet[] = [];
  let truncated = false;
  for (const sheet of sheets) {
    const doc = await getSheetDocument(db, sheet.id);
    const cellByPos = new Map(doc.cells.map((c) => [`${c.r}|${c.c}`, c]));
    // Excel-style view: frozen identifier columns of the master + the last 3 filled cells of each vendor's row.
    const frozenFallback = doc.config.freezeColumns <= 0;
    const frozenCount = Math.min(doc.columns.length, frozenFallback ? 1 : doc.config.freezeColumns);
    const gridSheet: ComparisonGridSheet = { sheetId: sheet.id, sheetName: sheet.name, frozenHeaders: doc.columns.slice(0, frozenCount).map((c, i) => c.header || `Column ${i + 1}`), frozenFallback, rows: [], truncated: false };
    for (let r = 0; r < doc.rows.length; r++) {
      const row = doc.rows[r]!;
      const frozen: CompareValue[] = [];
      for (let c = 0; c < frozenCount; c++) {
        const v = cellByPos.get(`${r}|${c}`)?.v as CompareValue | undefined;
        frozen.push(v === undefined || isEmpty(v as CellScalar) ? null : v);
      }
      const perVendor = picked.map((p) => {
        const vsId = sheetIdByWbSheet.get(`${p.vendorWorkbookId}|${sheet.id}`);
        const found: { v: CompareValue; header: string }[] = [];
        for (let c = doc.columns.length - 1; c >= frozenCount && found.length < GRID_MAX_CELLS; c--) {
          const col = doc.columns[c]!;
          const m = cellByPos.get(`${r}|${c}`);
          const access = effectiveCellAccess(col, row, m?.p ?? null);
          if (!access.visible) continue;
          const resp = vsId ? responsesBySheet.get(vsId)?.get(`${row.id}|${col.id}`) : undefined;
          const value = (access.editable ? (resp ? resp.value : (m?.p?.defaultValue ?? col.defaultValue ?? m?.v ?? null)) : (m?.v ?? null)) as CompareValue;
          if (!isEmpty(value as CellScalar)) found.push({ v: value, header: col.header || `Column ${c + 1}` });
        }
        return found.reverse();
      });
      if (frozen.every((v) => v === null) && perVendor.every((x) => x.length === 0)) continue; // nothing in this row
      if (gridSheet.rows.length >= MAX_COMPARISON_LINES) {
        gridSheet.truncated = true;
        continue;
      }
      gridSheet.rows.push({ frozen, vendors: perVendor });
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
