import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { axisMap, isIdentity, sheetsRead, shiftFormula, type AxisMap, type SheetMap } from '../../shared/formula-shift.js';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { insertAdditions } from '../../shared/vendor-removals.js';
import { assertTestCodeForChange } from '../config/test-records.js';
import type { Database } from '../db/client.js';
import { masterColumns, masterRows, masterSheets, vendorResponses, vendorSheets, vendorWorkbookAdditions, vendorWorkbookRemovals, vendorWorkbooks } from '../db/schema/index.js';
import { conflict, notFound, validationFailed } from '../http/errors.js';
import type { AuditMeta } from './admin.js';
import { recordActivity } from './audit.js';
import { parseSheetConfig } from './sheet-document.js';
import { additionJson, toAdditions, type RawAddition, type VendorCopy } from './vendor-copy.js';

/*
 * Rows, columns and worksheets of ONE vendor's workbook, changed by the Admin.
 *
 * Every change stays in that vendor's workbook: the master and the other vendors are never touched. Removed rows / columns are only left
 * out (vendor_workbook_removals), added ones are kept apart from the master (vendor_workbook_additions). The rows above and the columns
 * left of the frozen lines are the same in every workbook, so those are added or deleted in the master workbook only.
 */

const MAX_VENDOR_COLUMNS = 200;

export const removeFromWorkbookSchema = z.object({
  columnIds: z.array(z.uuid()).max(500).default([]),
  rowIds: z.array(z.uuid()).max(5000).default([]),
});
export type RemoveFromWorkbookInput = z.infer<typeof removeFromWorkbookSchema>;

export const addToWorkbookSchema = z.object({
  kind: z.enum(['row', 'column']),
  /** The row / column the new ones follow (null = at the start; only possible when nothing is frozen). */
  afterId: z.uuid().nullable(),
  count: z.number().int().min(1).max(200),
});
export type AddToWorkbookInput = z.infer<typeof addToWorkbookSchema>;

export const vendorSheetNameSchema = z.object({ name: z.string().trim().min(1).max(100) });

// ------------------------------------------------------------------ layouts
interface SheetLayout {
  sheetId: string;
  masterName: string;
  name: string;
  extra: boolean;
  /** Ids in the master's order (what the master's formulas count in). */
  master: { columns: string[]; rows: string[] };
  /** Ids in this vendor's order, as the Admin sees the workbook. */
  now: { columns: string[]; rows: string[] };
  frozen: { columns: Set<string>; rows: Set<string> };
}

type RawLayout = {
  id: string; masterName: string; name: string | null; extra: boolean; config: unknown;
  columns: { id: string; forVendors: unknown; forVendor: unknown; visible: boolean }[]; rows: string[];
  removals: [string | null, string | null][]; additions: RawAddition[];
};

/** The positions of the rows and columns of some worksheets (ids only: no cell is read). */
async function loadLayouts(db: Database, vendorWorkbookId: string, sheetIds: string[] | null, vendorView = false): Promise<SheetLayout[]> {
  const res = (await db.execute(sql`
    select json_build_object(
      'id', s.id, 'masterName', s.name, 'name', vs.name, 'extra', s.extra_for_vendor_workbook_id is not null, 'config', s.config, 'vendorId', w.vendor_id,
      'columns', (select coalesce(json_agg(json_build_object('id', id, 'forVendors', options->'forVendors', 'forVendor', options->'forVendor', 'visible', visible_to_vendors) order by position, created_at), '[]'::json) from master_columns where sheet_id = s.id and archived_at is null),
      'rows', (select coalesce(json_agg(id order by position, created_at), '[]'::json) from master_rows where sheet_id = s.id and archived_at is null),
      'removals', (select coalesce(json_agg(json_build_array(column_id, row_id)), '[]'::json) from vendor_workbook_removals where vendor_workbook_id = w.id and master_sheet_id = s.id),
      'additions', (select coalesce(json_agg(${additionJson} order by a.seq), '[]'::json) from vendor_workbook_additions a where a.vendor_workbook_id = w.id and a.master_sheet_id = s.id)
    ) as layout
      from vendor_sheets vs
      join vendor_workbooks w on w.id = vs.vendor_workbook_id
      join master_sheets s on s.id = vs.master_sheet_id
     where vs.vendor_workbook_id = ${vendorWorkbookId} and vs.archived_at is null and s.archived_at is null
       ${sheetIds ? sql`and s.id in (${sql.join(sheetIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}`)) as unknown as { rows: { layout: (RawLayout & { vendorId: string }) | string }[] };
  return res.rows.map(({ layout }) => {
    const l = typeof layout === 'string' ? (JSON.parse(layout) as RawLayout & { vendorId: string }) : layout;
    const config = parseSheetConfig(l.config);
    const removed = new Set(l.removals.flat());
    const add = toAdditions(l.additions);
    const place = (ids: string[], additions: typeof add.columns | typeof add.rows) =>
      insertAdditions(ids.map((id) => ({ id })), additions.map((a) => ({ ...a, item: { id: a.item.id } }))).map((x) => x.id).filter((id) => !removed.has(id));
    const mine = (c: RawLayout['columns'][number]) => {
      const only = Array.isArray(c.forVendors) ? c.forVendors : typeof c.forVendor === 'string' ? [c.forVendor] : null;
      return (!only || only.includes(l.vendorId)) && (!vendorView || c.visible);
    };
    const hidden = new Set(l.columns.filter((c) => !mine(c)).map((c) => c.id));
    const columns = l.columns.map((c) => c.id);
    return {
      sheetId: l.id,
      masterName: l.masterName,
      name: l.name ?? l.masterName,
      extra: l.extra,
      master: { columns, rows: l.rows },
      now: { columns: place(columns, add.columns).filter((id) => !hidden.has(id)), rows: place(l.rows, add.rows) },
      frozen: { columns: new Set(columns.slice(0, config.freezeColumns)), rows: new Set(l.rows.slice(0, config.freezeRows)) },
    };
  });
}

// ------------------------------------------------------------------ formulas
const NAMES = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Turns a formula of the master worksheet into the same formula for this vendor's copy, whose rows and columns can sit elsewhere. Null =
 * a cell the formula needs is not in the copy: the last value is kept as plain content.
 */
export async function formulaShifter(
  db: Database,
  copy: VendorCopy,
  original: { name: string; columns: { id: string }[]; rows: { id: string }[] },
  now: { columns: { id: string }[]; rows: { id: string }[] },
  cells: { f?: string | null | undefined }[],
  vendorView: boolean,
): Promise<(formula: string) => string | null> {
  const ids = (list: { id: string }[]) => list.map((x) => x.id);
  const cols = axisMap(ids(original.columns), ids(now.columns));
  const rows = axisMap(ids(original.rows), ids(now.rows));
  const own: SheetMap | undefined = isIdentity(cols) && isIdentity(rows) && copy.name === null ? undefined : { rows, cols, ...(copy.name !== null ? { name: copy.name } : {}) };
  const others = copy.othersChanged ? cells.flatMap((c) => (c.f?.includes('!') ? sheetsRead(c.f) : [])).filter((n) => !NAMES(n, original.name)) : [];
  if (!own && !others.length) return (f) => f;
  const maps: { name: string; map: SheetMap }[] = others.length
    ? (await loadLayouts(db, copy.workbook.id, null, vendorView)).map((l) => ({
        name: l.masterName,
        map: { rows: axisMap(l.master.rows, l.now.rows), cols: axisMap(l.master.columns, l.now.columns), ...(l.name !== l.masterName ? { name: l.name } : {}) },
      }))
    : [];
  return (f) => shiftFormula(f, (sheet) => (sheet === null || NAMES(sheet, original.name) ? own : maps.find((m) => NAMES(m.name, sheet))?.map));
}

/** After a change: the formulas written in this vendor's workbook itself follow the rows, columns and names they read. */
async function followAnswers(tx: Database, vendorWorkbookId: string, sheetId: string, change: { oldName: string; cols: AxisMap; rows: AxisMap; name?: string }): Promise<void> {
  const answers = await tx
    .select({ id: vendorResponses.id, formula: vendorResponses.formula, sheetId: vendorResponses.masterSheetId })
    .from(vendorResponses)
    .innerJoin(vendorSheets, eq(vendorSheets.id, vendorResponses.vendorSheetId))
    .where(and(eq(vendorSheets.vendorWorkbookId, vendorWorkbookId), isNotNull(vendorResponses.formula)));
  const map: SheetMap = { cols: change.cols, rows: change.rows, ...(change.name !== undefined ? { name: change.name } : {}) };
  for (const a of answers) {
    const next = shiftFormula(a.formula!, (sheet) => ((sheet === null ? a.sheetId === sheetId : NAMES(sheet, change.oldName)) ? map : undefined));
    if (next === a.formula) continue;
    await tx.update(vendorResponses).set({ formula: next, version: sql`${vendorResponses.version} + 1`, updatedAt: new Date() }).where(eq(vendorResponses.id, a.id));
  }
}

// ------------------------------------------------------------------ changes
type Workbook = typeof vendorWorkbooks.$inferSelect;
const SAME: AxisMap = { to: [], size: 0 };

/** Runs one change with the vendor workbook locked, and writes it to the activity log. */
async function change<T>(db: Database, admin: SessionUser, vendorWorkbookId: string, meta: AuditMeta, action: string, run: (tx: Database, wb: Workbook) => Promise<{ result: T; metadata: Record<string, unknown> }>): Promise<T> {
  return db.transaction(async (t) => {
    const tx = t as unknown as Database;
    const [wb] = await tx.select().from(vendorWorkbooks).where(eq(vendorWorkbooks.id, vendorWorkbookId)).for('update').limit(1);
    if (!wb) throw notFound('Workbook not found');
    assertTestCodeForChange(wb.code, 'workbook');
    const { result, metadata } = await run(tx, wb);
    await tx.update(vendorWorkbooks).set({ updatedAt: new Date() }).where(eq(vendorWorkbooks.id, wb.id));
    await recordActivity(tx, { actorUserId: admin.id, actorRole: admin.role, action, entityType: 'vendor_workbook', entityId: wb.id, masterWorkbookId: wb.masterWorkbookId, vendorWorkbookId: wb.id, metadata, ...meta });
    return result;
  });
}

async function layoutOf(tx: Database, vendorWorkbookId: string, sheetId: string): Promise<SheetLayout> {
  const [l] = await loadLayouts(tx, vendorWorkbookId, [sheetId]);
  if (!l) throw notFound('Worksheet not found in this workbook');
  return l;
}

const FROZEN = 'Rows above and columns left of the frozen lines are added or deleted in the master workbook only.';

/** Admin only: leaves the chosen columns / rows out of ONE vendor's workbook. The master and the other vendors keep them. */
export async function removeFromVendorWorkbook(db: Database, admin: SessionUser, vendorWorkbookId: string, masterSheetId: string, input: RemoveFromWorkbookInput, meta: AuditMeta) {
  if (!input.columnIds.length && !input.rowIds.length) throw validationFailed([{ path: 'columnIds', message: 'Nothing to remove' }]);
  return change(db, admin, vendorWorkbookId, meta, 'vendor_workbook.structure_removed', async (tx, wb) => {
    const before = await layoutOf(tx, wb.id, masterSheetId);
    // Only ids of this worksheet count (anything else looks like "not found").
    const cols = input.columnIds.length ? await tx.select({ id: masterColumns.id }).from(masterColumns).where(and(eq(masterColumns.sheetId, masterSheetId), inArray(masterColumns.id, input.columnIds))) : [];
    const rows = input.rowIds.length ? await tx.select({ id: masterRows.id }).from(masterRows).where(and(eq(masterRows.sheetId, masterSheetId), inArray(masterRows.id, input.rowIds))) : [];
    if (cols.length !== input.columnIds.length || rows.length !== input.rowIds.length) throw notFound('Column or row not found in this worksheet');
    if (!before.extra && (cols.some((c) => before.frozen.columns.has(c.id)) || rows.some((r) => before.frozen.rows.has(r.id)))) throw conflict(FROZEN);
    const gone = new Set([...cols, ...rows].map((x) => x.id));
    const now = { columns: before.now.columns.filter((id) => !gone.has(id)), rows: before.now.rows.filter((id) => !gone.has(id)) };
    if (!now.columns.length || !now.rows.length) throw conflict('A worksheet needs at least one row and one column.');
    await tx
      .insert(vendorWorkbookRemovals)
      .values([
        ...cols.map((c) => ({ vendorWorkbookId: wb.id, masterSheetId, columnId: c.id, rowId: null, removedBy: admin.id })),
        ...rows.map((r) => ({ vendorWorkbookId: wb.id, masterSheetId, columnId: null, rowId: r.id, removedBy: admin.id })),
      ])
      .onConflictDoNothing();
    await followAnswers(tx, wb.id, masterSheetId, { oldName: before.name, cols: axisMap(before.now.columns, now.columns), rows: axisMap(before.now.rows, now.rows) });
    return { result: { removedColumns: cols.length, removedRows: rows.length }, metadata: { sheetId: masterSheetId, columns: cols.length, rows: rows.length } };
  });
}

/** Admin only: adds empty rows / columns to ONE vendor's workbook, directly after `afterId`. */
export async function addToVendorWorkbook(db: Database, admin: SessionUser, vendorWorkbookId: string, masterSheetId: string, input: AddToWorkbookInput, meta: AuditMeta) {
  return change(db, admin, vendorWorkbookId, meta, 'vendor_workbook.structure_added', async (tx, wb) => {
    const before = await layoutOf(tx, wb.id, masterSheetId);
    const isRow = input.kind === 'row';
    const list = isRow ? before.now.rows : before.now.columns;
    const frozen = isRow ? before.frozen.rows : before.frozen.columns;
    const at = input.afterId === null ? 0 : list.indexOf(input.afterId) + 1;
    if (input.afterId !== null && at === 0) throw notFound('Column or row not found in this worksheet');
    if (!before.extra && list.slice(at).some((id) => frozen.has(id))) throw conflict(FROZEN);
    if (!isRow && list.length + input.count > MAX_VENDOR_COLUMNS) throw conflict(`A worksheet can have at most ${MAX_VENDOR_COLUMNS} columns.`);
    // Stored as archived items of version 0: no reader of the master sees them.
    const stored = Array.from({ length: input.count }, (_, i) => ({ sheetId: masterSheetId, position: at + i, introducedVersion: 0, archivedVersion: 0, archivedAt: new Date() }));
    let ids: string[];
    if (isRow) ids = (await tx.insert(masterRows).values(stored).returning({ id: masterRows.id })).map((x) => x.id);
    else {
      const [next] = input.afterId ? await tx.select({ width: masterColumns.width }).from(masterColumns).where(eq(masterColumns.id, input.afterId)).limit(1) : [];
      ids = (await tx.insert(masterColumns).values(stored.map((x) => ({ ...x, header: '', owner: 'VENDOR' as const, width: next?.width ?? 160 }))).returning({ id: masterColumns.id })).map((x) => x.id);
    }
    await tx.insert(vendorWorkbookAdditions).values(
      ids.map((id, i) => ({ vendorWorkbookId: wb.id, masterSheetId, columnId: isRow ? null : id, rowId: isRow ? id : null, afterId: i === 0 ? input.afterId : ids[i - 1]!, position: at + i, addedBy: admin.id })),
    );
    const now = [...list.slice(0, at), ...ids, ...list.slice(at)];
    const map = axisMap(list, now);
    await followAnswers(tx, wb.id, masterSheetId, { oldName: before.name, cols: isRow ? SAME : map, rows: isRow ? map : SAME });
    return { result: { ids }, metadata: { sheetId: masterSheetId, columns: isRow ? 0 : ids.length, rows: isRow ? ids.length : 0 } };
  });
}

const sheetNames = (tx: Database, vendorWorkbookId: string) =>
  tx
    .select({ sheetId: masterSheets.id, name: sql<string>`coalesce(${vendorSheets.name}, ${masterSheets.name})` })
    .from(vendorSheets)
    .innerJoin(masterSheets, eq(masterSheets.id, vendorSheets.masterSheetId))
    .where(and(eq(vendorSheets.vendorWorkbookId, vendorWorkbookId), isNull(vendorSheets.archivedAt), isNull(masterSheets.archivedAt)))
    .orderBy(asc(masterSheets.position));

/** Admin only: gives a worksheet another name in ONE vendor's workbook. */
export async function renameVendorSheet(db: Database, admin: SessionUser, vendorWorkbookId: string, masterSheetId: string, name: string, meta: AuditMeta) {
  return change(db, admin, vendorWorkbookId, meta, 'vendor_workbook.sheet_renamed', async (tx, wb) => {
    const all = await sheetNames(tx, wb.id);
    const mine = all.find((s) => s.sheetId === masterSheetId);
    if (!mine) throw notFound('Worksheet not found in this workbook');
    if (NAMES(name, 'Index') || all.some((s) => s !== mine && NAMES(s.name, name))) throw conflict(`This workbook already has a worksheet named "${name}".`);
    await tx.update(vendorSheets).set({ name, updatedAt: new Date() }).where(and(eq(vendorSheets.vendorWorkbookId, wb.id), eq(vendorSheets.masterSheetId, masterSheetId)));
    await followAnswers(tx, wb.id, masterSheetId, { oldName: mine.name, cols: SAME, rows: SAME, name });
    return { result: { name }, metadata: { sheetId: masterSheetId, from: mine.name, to: name } };
  });
}

/** Admin only: takes a worksheet out of ONE vendor's workbook (its answers stay in the database). */
export async function removeVendorSheet(db: Database, admin: SessionUser, vendorWorkbookId: string, masterSheetId: string, meta: AuditMeta) {
  return change(db, admin, vendorWorkbookId, meta, 'vendor_workbook.sheet_removed', async (tx, wb) => {
    const all = await sheetNames(tx, wb.id);
    const mine = all.find((s) => s.sheetId === masterSheetId);
    if (!mine) throw notFound('Worksheet not found in this workbook');
    if (all.length < 2) throw conflict('A workbook needs at least one worksheet.');
    const now = new Date();
    await tx.update(vendorSheets).set({ archivedAt: now, updatedAt: now }).where(and(eq(vendorSheets.vendorWorkbookId, wb.id), eq(vendorSheets.masterSheetId, masterSheetId)));
    return { result: { removed: true }, metadata: { sheetId: masterSheetId, name: mine.name } };
  });
}
