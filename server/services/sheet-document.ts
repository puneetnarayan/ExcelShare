import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { CellScalar } from '../../shared/cell-values.js';
import {
  cellSettingsSchema,
  sheetConfigSchema,
  validationRuleSchema,
  type CellSettings,
  type DocCell,
  type DocColumn,
  type DocRow,
  type SaveSheetDocumentInput,
  type SheetConfig,
  type SheetDocument,
} from '../../shared/sheet-document.js';
import type { Database } from '../db/client.js';
import { orUntilMigrated } from '../db/tolerant.js';
import { keepMasterDocument, keptMasterDocument } from './master-doc-cache.js';
import { FIRST_PUBLISHED, netChangesSince, type CellChange } from './master-changes.js';
import { resolveImages } from '../../shared/sheet-images.js';
import { cellChangeHistory, masterCells, masterColumns, masterRows, masterSheets, vendorWorkbooks } from '../db/schema/index.js';
import { conflict, notFound, validationFailed } from '../http/errors.js';
import type { AuditMeta } from './admin.js';
import { asDb, audit, applyOrder, lockSheet, touchWorkbook, workingVersion } from './master-workbooks.js';

/*
 * Whole-sheet load/save for the spreadsheet editor (Phase 4B).
 *
 * Save semantics (one transaction, after the sheet row is locked):
 *  - Optimistic concurrency: baseRevision must equal the stored revision, otherwise 409 and
 *    nothing is written. Every successful save increments the revision.
 *  - Rows/columns are matched by UUID. Unknown ids are inserted (the client generated them);
 *    active ids that are no longer posted are ARCHIVED, never deleted (history stays valid).
 *  - Only the posted (changed) cells are written; each value change appends cell_change_history.
 *  - Master content never comes from vendors: this module is Admin-only (see the routes).
 */

const CHUNK = 500;
const chunks = <T>(items: T[], size = CHUNK): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isEmptyObject = (o: unknown) => !o || (typeof o === 'object' && Object.keys(o as object).length === 0);

interface StoredOptions {
  choices?: string[];
  defaultValue?: CellScalar;
  currency?: string;
  validation?: unknown;
  adminReview?: boolean;
  vendorComment?: boolean;
  forVendors?: string[];
  forVendor?: string; // older single-vendor form
}
const readOptions = (raw: unknown): StoredOptions => (raw && typeof raw === 'object' ? (raw as StoredOptions) : {});

function parseSettings(raw: unknown): CellSettings | null {
  if (isEmptyObject(raw)) return null;
  const parsed = cellSettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Width that shows the whole header of an added Admin / vendor comment column (11 px text; the compact view shrinks columns to about 72%). */
export const fittedWidth = (header: string): number => Math.max(220, Math.ceil(9.5 * (header.length + 4) + 20));

export function parseSheetConfig(raw: unknown): SheetConfig {
  const parsed = sheetConfigSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : { merges: [], freezeRows: 0, freezeColumns: 0 };
}

const latest = (a: Date, b: Date | undefined): Date => (b && b > a ? b : a);

// ================================================================== load
type RawCell = [column: number, value: { v?: CellScalar } | null, formula: string | null, style: number | null, settings: Record<string, unknown> | null];
interface RawCells {
  /** Column ids; a cell names its column by its place in this list (from 1). */
  cols: string[];
  /** Each different style once; a cell names it by its place in this list (from 1). */
  styles: Record<string, unknown>[];
  /** [row id, its cells] - rows without a cell that holds anything are left out. */
  rows: [string, RawCell[]][];
  /** [id, newest edit of any cell in it] for the columns and the rows. */
  colAt: [string, string][];
  rowAt: [string, string][];
}
interface RawSheet {
  id: string;
  workbookId: string;
  name: string;
  revision: number;
  config: unknown;
  extra: boolean;
  columns: { id: string; header: string; dataType: DocColumn['dataType']; owner: DocColumn['owner']; isRequired: boolean; visibleToVendors: boolean; width: number; options: unknown; createdAt: string; updatedAt: string }[];
  rows: [id: string, height: number | null, vendorEditable: boolean | null, isRequired: boolean, allowVendorDelete: boolean, isLocked: boolean, updatedAt: string][];
  cells: RawCells;
  images: [id: string, imageId: string, columnId: string | null, rowId: string | null, columnIndex: number, rowIndex: number, colOffset: number, rowOffset: number, width: number, height: number][];
}
/**
 * Whole worksheets as ONE compact result each, any number of them with one statement (every statement is a trip to the database and back).
 * Reading the cell table row by row repeats three ids and the whole formatting for every cell (thousands of cells share a handful of
 * styles), which made up most of the data the database had to send for one worksheet.
 */
const loadSheets = (db: Database, sheetIds: string[]): Promise<RawSheet[]> =>
  orUntilMigrated(() => readSheets(db, sheetIds, true), () => readSheets(db, sheetIds, false)); // until migration 0015 has been applied, worksheets open without their pictures

async function readSheets(db: Database, sheetIds: string[], withImages: boolean): Promise<RawSheet[]> {
  const res = (await db.execute(sql`
    select json_build_object(
      'id', s.id, 'workbookId', s.master_workbook_id, 'name', s.name, 'revision', s.revision, 'config', s.config, 'extra', s.extra_for_vendor_workbook_id is not null,
      'columns', (select coalesce(json_agg(json_build_object('id', id, 'header', header, 'dataType', data_type, 'owner', owner, 'isRequired', is_required, 'visibleToVendors', visible_to_vendors, 'width', width, 'options', options, 'createdAt', created_at, 'updatedAt', updated_at) order by position, created_at), '[]'::json)
                    from master_columns where sheet_id = s.id and archived_at is null),
      'rows', (select coalesce(json_agg(json_build_array(id, height, vendor_editable, is_required, allow_vendor_delete, is_locked, updated_at) order by position, created_at), '[]'::json)
                 from master_rows where sheet_id = s.id and archived_at is null),
      'images', ${!withImages ? sql`'[]'::json` : sql`(select coalesce(json_agg(json_build_array(id, image_id, column_id, row_id, column_index, row_index, col_offset, row_offset, width, height) order by created_at, id), '[]'::json)
                   from master_sheet_images where master_sheet_id = s.id)`},
      'cells', (
        with c as (select row_id, column_id, value, formula, style, settings, updated_at from master_cells where sheet_id = s.id),
        cols as (select id, row_number() over (order by position, created_at, id) as n from master_columns where sheet_id = s.id and archived_at is null),
        styles as (select style, row_number() over (order by style) as n from (select distinct style from c where style <> '{}'::jsonb) d),
        kept as (
          select c.row_id, cols.n as col, json_build_array(cols.n, c.value, c.formula, styles.n, nullif(c.settings, '{}'::jsonb)) as cell
            from c
            join cols on cols.id = c.column_id
            left join styles on styles.style = c.style
           where styles.n is not null or c.settings <> '{}'::jsonb or coalesce(c.formula, '') <> '' or coalesce(c.value->'v', 'null'::jsonb) <> 'null'::jsonb
        )
        select json_build_object(
          'cols', (select coalesce(json_agg(id order by n), '[]'::json) from cols),
          'styles', (select coalesce(json_agg(style order by n), '[]'::json) from styles),
          'rows', (select coalesce(json_agg(json_build_array(row_id, cells)), '[]'::json) from (select row_id, json_agg(cell order by col) as cells from kept group by row_id) r),
          'colAt', (select coalesce(json_agg(json_build_array(column_id, at)), '[]'::json) from (select column_id, max(updated_at) as at from c group by column_id) x),
          'rowAt', (select coalesce(json_agg(json_build_array(row_id, at)), '[]'::json) from (select row_id, max(updated_at) as at from c group by row_id) y)
        ))
    ) as doc
      from master_sheets s where s.id in (${sql.join(sheetIds.map((id) => sql`${id}::uuid`), sql`, `)})`)) as unknown as { rows: { doc: RawSheet | string }[] };
  return res.rows.map(({ doc }) => (typeof doc === 'string' ? (JSON.parse(doc) as RawSheet) : doc));
}

/**
 * `masterKey` is the master part of the document's fingerprint (see doc-etag.ts). With it, a copy this server still holds of exactly that
 * version is used and the cells are not read again; without it the worksheet is always read from the database.
 */
export async function getSheetDocument(db: Database, sheetId: string, masterKey?: string | null): Promise<SheetDocument> {
  return (await getSheetDocuments(db, [sheetId], masterKey ? new Map([[sheetId, masterKey]]) : undefined))[0]!;
}

/** Several worksheets of ONE master workbook, in the given order; those that have to be read are read together. `keys` holds each one's masterKey. */
export async function getSheetDocuments(db: Database, sheetIds: string[], keys: ReadonlyMap<string, string> = new Map()): Promise<SheetDocument[]> {
  const docs = new Map<string, SheetDocument>();
  for (const id of sheetIds) {
    const key = keys.get(id);
    const held = key ? keptMasterDocument(id, key) : null;
    if (held) docs.set(id, held);
  }
  const missing = sheetIds.filter((id) => !docs.has(id));
  if (missing.length) {
    const sheets = await loadSheets(db, missing);
    // Content changed after the first publication stays marked (bright yellow) for the Admin.
    const changes = sheets.length ? await netChangesSince(db, sheets[0]!.workbookId, FIRST_PUBLISHED, sheets.map((x) => x.id)) : [];
    for (const sheet of sheets) {
      const doc = buildDocument(sheet, changes.filter((c) => c.sheetId === sheet.id));
      const key = keys.get(sheet.id);
      if (key) keepMasterDocument(sheet.id, key, doc);
      docs.set(sheet.id, doc);
    }
  }
  return sheetIds.map((id) => {
    const doc = docs.get(id);
    if (!doc) throw notFound('Sheet not found');
    return doc;
  });
}

function buildDocument(sheet: RawSheet, changes: CellChange[]): SheetDocument {
  const { columns: cols, cells } = sheet;
  const rows = sheet.rows.map(([id, height, vendorEditable, isRequired, allowVendorDelete, isLocked, updatedAt]) => ({ id, height, vendorEditable, isRequired, allowVendorDelete, isLocked, updatedAt: new Date(updatedAt) }));

  const colIndex = new Map(cols.map((c, i) => [c.id, i]));
  const rowIndex = new Map(rows.map((r, i) => [r.id, i]));
  // "Changed on" for the column / row headers: the newest edit of any cell in it (or of its own settings).
  const colChanged = new Map(cells.colAt.map(([id, at]) => [id, new Date(at)]));
  const rowChanged = new Map(cells.rowAt.map(([id, at]) => [id, new Date(at)]));

  const columns: DocColumn[] = cols.map((c) => {
    const o = readOptions(c.options);
    const rule = validationRuleSchema.safeParse(o.validation);
    return {
      id: c.id,
      header: c.header,
      dataType: c.dataType,
      owner: c.owner,
      isRequired: c.isRequired,
      visibleToVendors: c.visibleToVendors,
      width: o.adminReview === true || o.vendorComment === true ? Math.max(c.width, fittedWidth(c.header)) : c.width,
      choices: Array.isArray(o.choices) ? o.choices.filter((x): x is string => typeof x === 'string') : [],
      defaultValue: o.defaultValue ?? null,
      currency: typeof o.currency === 'string' ? o.currency : null,
      validation: rule.success ? rule.data : null,
      ...(o.adminReview === true ? { adminReview: true } : {}),
      ...(o.vendorComment === true ? { vendorComment: true } : {}),
      ...(Array.isArray(o.forVendors) ? { forVendors: o.forVendors.filter((x): x is string => typeof x === 'string') } : typeof o.forVendor === 'string' ? { forVendors: [o.forVendor] } : {}),
      changedAt: latest(new Date(c.updatedAt), colChanged.get(c.id))?.toISOString() ?? null,
      changedKind: 'changed' as const,
      ...(o.adminReview === true || o.vendorComment === true ? { addedAt: new Date(c.createdAt).toISOString() } : {}),
    };
  });
  const docRows: DocRow[] = rows.map((r) => ({
    id: r.id,
    height: r.height,
    vendorEditable: r.vendorEditable,
    isRequired: r.isRequired,
    allowVendorDelete: r.allowVendorDelete,
    isLocked: r.isLocked,
    changedAt: latest(r.updatedAt, rowChanged.get(r.id))?.toISOString() ?? null,
    changedKind: 'changed' as const,
  }));

  const styles: Record<string, Record<string, unknown>> = Object.fromEntries(cells.styles.map((style, i) => [`s${i + 1}`, style]));
  const docCells: DocCell[] = [];
  for (const [rowId, rowCells] of cells.rows) {
    const r = rowIndex.get(rowId);
    if (r === undefined) continue; // belongs to an archived row
    for (const [col, rawValue, formula, style, rawSettings] of rowCells) {
      const c = colIndex.get(cells.cols[col - 1]!);
      if (c === undefined) continue;
      const settings = parseSettings(rawSettings);
      const v = rawValue?.v ?? null;
      if (v === null && !formula && !style && !settings) continue;
      const out: DocCell = { r, c, v };
      if (formula) out.f = formula;
      if (style) out.s = `s${style}`;
      if (settings) out.p = settings;
      docCells.push(out);
    }
  }

  const changed: { r: number; c: number }[] = [];
  for (const ch of changes) {
    const r = rowIndex.get(ch.rowId);
    const c = colIndex.get(ch.columnId);
    if (r !== undefined && c !== undefined) changed.push({ r, c });
  }

  return {
    sheetId: sheet.id,
    workbookId: sheet.workbookId,
    name: sheet.name,
    revision: sheet.revision,
    columns,
    rows: docRows,
    cells: docCells,
    styles,
    config: parseSheetConfig(sheet.config),
    ...(sheet.extra ? { extra: true } : {}),
    changed,
    images: resolveImages(
      sheet.images.map(([id, imageId, columnId, rowId, columnIndex, rowIndex, colOffset, rowOffset, width, height]) => ({ id, imageId, columnId, rowId, columnIndex, rowIndex, colOffset, rowOffset, width, height })),
      columns.map((c) => c.id),
      docRows.map((r) => r.id),
    ),
  };
}

// ================================================================== save
export interface SaveResult {
  revision: number;
  columns: { inserted: number; updated: number; archived: number };
  rows: { inserted: number; updated: number; archived: number };
  cells: { written: number; unchanged: number };
}

function assertDocumentConsistent(input: SaveSheetDocumentInput) {
  const bad = (path: string, message: string) => validationFailed([{ path, message }]);
  if (new Set(input.columns.map((c) => c.id)).size !== input.columns.length) throw bad('columns', 'Duplicate column ids');
  if (new Set(input.rows.map((r) => r.id)).size !== input.rows.length) throw bad('rows', 'Duplicate row ids');
  const seen = new Set<number>();
  for (const [i, cell] of input.cells.entries()) {
    if (cell.r >= input.rows.length) throw bad(`cells.${i}.r`, 'Row index is outside the sheet');
    if (cell.c >= input.columns.length) throw bad(`cells.${i}.c`, 'Column index is outside the sheet');
    const key = cell.r * 1000 + cell.c;
    if (seen.has(key)) throw bad(`cells.${i}`, 'The same cell is listed twice');
    seen.add(key);
    if (cell.s && !input.styles[cell.s]) throw bad(`cells.${i}.s`, 'Unknown style');
    if (cell.f && !cell.f.startsWith('=')) throw bad(`cells.${i}.f`, 'A formula must start with "="');
  }
  for (const [i, col] of input.columns.entries()) {
    if (col.dataType === 'SELECT' && col.choices.length === 0 && !(col.validation?.type === 'list')) {
      throw bad(`columns.${i}.choices`, 'A dropdown column needs at least one option');
    }
  }
  const { merges } = input.config;
  for (const [i, m] of merges.entries()) {
    if (m.r2 < m.r1 || m.c2 < m.c1) throw bad(`config.merges.${i}`, 'Merged range is inverted');
    if (m.r2 >= input.rows.length || m.c2 >= input.columns.length) throw bad(`config.merges.${i}`, 'Merged range is outside the sheet');
  }
}

export async function saveSheetDocument(
  db: Database,
  sheetId: string,
  input: SaveSheetDocumentInput,
  actor: SessionUser,
  meta: AuditMeta,
  opts: { source?: 'UI' | 'IMPORT' } = {},
): Promise<SaveResult> {
  assertDocumentConsistent(input);
  const source = opts.source ?? 'UI';

  return db.transaction(async (tx) => {
    const { wb, sheet } = await lockSheet(asDb(tx), sheetId);
    if (sheet.revision !== input.baseRevision) {
      throw conflict('This worksheet was changed by someone else. Reload to see the latest version before saving.', {
        currentRevision: sheet.revision,
      });
    }
    const version = workingVersion(wb);
    // A whole worksheet imported into a package that vendors already have (Flow): all of it is new, so its cells are not marked one by
    // one as "changed after the allotment" and are not listed one by one in the next version. Later edits are recorded as always.
    const firstFill = source === 'IMPORT' && sheet.revision === 0 && (await tx.select({ id: vendorWorkbooks.id }).from(vendorWorkbooks).where(eq(vendorWorkbooks.masterWorkbookId, wb.id)).limit(1)).length > 0;
    const now = new Date();

    // ---- ids must not belong to another sheet --------------------------------------------
    const colIds = input.columns.map((c) => c.id);
    const rowIds = input.rows.map((r) => r.id);
    const [existingCols, existingRows] = await Promise.all([
      tx.select().from(masterColumns).where(eq(masterColumns.sheetId, sheetId)),
      tx.select().from(masterRows).where(eq(masterRows.sheetId, sheetId)),
    ]);
    const colById = new Map(existingCols.map((c) => [c.id, c]));
    const rowById = new Map(existingRows.map((r) => [r.id, r]));
    const foreign = async (table: typeof masterColumns | typeof masterRows, ids: string[], known: Map<string, unknown>) => {
      const unknown = ids.filter((id) => !known.has(id));
      for (const part of chunks(unknown, 1000)) {
        const hit = await tx.select({ id: table.id }).from(table).where(inArray(table.id, part)).limit(1);
        if (hit.length)
          throw validationFailed([
            {
              path: 'ids',
              message: 'An id is already used by another worksheet',
            },
          ]);
      }
    };
    await foreign(masterColumns, colIds, colById);
    await foreign(masterRows, rowIds, rowById);
    for (const id of colIds)
      if (colById.get(id)?.archivedAt) throw conflict('A removed column cannot be brought back by saving. Reload the worksheet.');
    for (const id of rowIds)
      if (rowById.get(id)?.archivedAt) throw conflict('A removed row cannot be brought back by saving. Reload the worksheet.');

    // ---- columns ------------------------------------------------------------------------------
    const stats = {
      columns: { inserted: 0, updated: 0, archived: 0 },
      rows: { inserted: 0, updated: 0, archived: 0 },
      cells: { written: 0, unchanged: 0 },
    };
    const colValues = (c: DocColumn, position: number) => ({
      header: c.header,
      position,
      dataType: c.dataType,
      owner: c.owner,
      isRequired: c.isRequired,
      visibleToVendors: c.visibleToVendors,
      width: c.width,
      options: {
        ...(c.choices.length ? { choices: c.choices } : {}),
        ...(c.defaultValue !== null ? { defaultValue: c.defaultValue } : {}),
        ...(c.currency ? { currency: c.currency } : {}),
        ...(c.validation ? { validation: c.validation } : {}),
      } as Record<string, unknown>,
    });
    const newCols = input.columns.flatMap((c, i) =>
      colById.has(c.id)
        ? []
        : [
            {
              id: c.id,
              sheetId,
              introducedVersion: version,
              ...colValues(c, i),
            },
          ],
    );
    for (const part of chunks(newCols, 200)) await tx.insert(masterColumns).values(part);
    stats.columns.inserted = newCols.length;
    for (const [i, c] of input.columns.entries()) {
      const old = colById.get(c.id);
      if (!old) continue;
      const next = colValues(c, i);
      // The Admin-review flag is server-owned: the editor never sends it, so keep what is stored.
      if ((old.options as { adminReview?: boolean } | null)?.adminReview === true) (next.options as Record<string, unknown>).adminReview = true;
      if ((old.options as { vendorComment?: boolean } | null)?.vendorComment === true) (next.options as Record<string, unknown>).vendorComment = true;
      const oldOpts = (old.options ?? {}) as { forVendors?: unknown; forVendor?: unknown };
      if (Array.isArray(oldOpts.forVendors)) (next.options as Record<string, unknown>).forVendors = oldOpts.forVendors;
      else if (typeof oldOpts.forVendor === 'string') (next.options as Record<string, unknown>).forVendors = [oldOpts.forVendor];
      const changed =
        old.header !== next.header ||
        old.dataType !== next.dataType ||
        old.owner !== next.owner ||
        old.isRequired !== next.isRequired ||
        old.visibleToVendors !== next.visibleToVendors ||
        old.width !== next.width ||
        !same(old.options, next.options);
      if (!changed) continue;
      const { position: _ignored, ...rest } = next;
      void _ignored;
      await tx
        .update(masterColumns)
        .set({ ...rest, updatedAt: now })
        .where(eq(masterColumns.id, c.id));
      stats.columns.updated++;
    }
    const goneCols = existingCols.filter((c) => !c.archivedAt && !colIds.includes(c.id)).map((c) => c.id);
    for (const part of chunks(goneCols, 1000)) {
      await tx
        .update(masterColumns)
        .set({ archivedAt: now, archivedVersion: version, updatedAt: now })
        .where(inArray(masterColumns.id, part));
    }
    stats.columns.archived = goneCols.length;
    const colOrderChanged = input.columns.some((c, i) => colById.get(c.id)?.position !== i);
    if (colIds.length && (colOrderChanged || newCols.length)) await applyOrder(asDb(tx), 'master_columns', colIds);

    // ---- rows ---------------------------------------------------------------------------------
    const rowValues = (r: DocRow, position: number) => ({
      position,
      height: r.height,
      vendorEditable: r.vendorEditable,
      isRequired: r.isRequired,
      allowVendorDelete: r.allowVendorDelete,
      isLocked: r.isLocked,
    });
    const newRows = input.rows.flatMap((r, i) =>
      rowById.has(r.id)
        ? []
        : [
            {
              id: r.id,
              sheetId,
              introducedVersion: version,
              ...rowValues(r, i),
            },
          ],
    );
    for (const part of chunks(newRows, 500)) await tx.insert(masterRows).values(part);
    stats.rows.inserted = newRows.length;
    for (const [i, r] of input.rows.entries()) {
      const old = rowById.get(r.id);
      if (!old) continue;
      if (
        old.height === r.height &&
        old.vendorEditable === r.vendorEditable &&
        old.isRequired === r.isRequired &&
        old.allowVendorDelete === r.allowVendorDelete &&
        old.isLocked === r.isLocked
      ) {
        continue;
      }
      const { position: _ignored, ...rest } = rowValues(r, i);
      void _ignored;
      await tx
        .update(masterRows)
        .set({ ...rest, updatedAt: now })
        .where(eq(masterRows.id, r.id));
      stats.rows.updated++;
    }
    const goneRows = existingRows.filter((r) => !r.archivedAt && !rowIds.includes(r.id)).map((r) => r.id);
    for (const part of chunks(goneRows, 1000)) {
      await tx.update(masterRows).set({ archivedAt: now, archivedVersion: version, updatedAt: now }).where(inArray(masterRows.id, part));
    }
    stats.rows.archived = goneRows.length;
    const rowOrderChanged = input.rows.some((r, i) => rowById.get(r.id)?.position !== i);
    if (rowIds.length && (rowOrderChanged || newRows.length)) await applyOrder(asDb(tx), 'master_rows', rowIds);

    // ---- cells (only the changed ones are posted) -----------------------------------------------
    const touchedRowIds = [...new Set(input.cells.map((c) => rowIds[c.r]!))].filter((id) => rowById.has(id));
    const existingCells: (typeof masterCells.$inferSelect)[] = [];
    for (const part of chunks(touchedRowIds, 500)) {
      existingCells.push(
        ...(await tx
          .select()
          .from(masterCells)
          .where(and(eq(masterCells.sheetId, sheetId), inArray(masterCells.rowId, part)))),
      );
    }
    const cellKey = (rowId: string, colId: string) => `${rowId}|${colId}`;
    const existingByKey = new Map(existingCells.map((c) => [cellKey(c.rowId, c.columnId), c]));

    const upserts: (typeof masterCells.$inferInsert)[] = [];
    const history: (typeof cellChangeHistory.$inferInsert)[] = [];
    for (const cell of input.cells) {
      const rowId = rowIds[cell.r]!;
      const columnId = colIds[cell.c]!;
      const value = cell.v ?? null;
      const formula = cell.f ?? null;
      const style = cell.s ? (input.styles[cell.s] ?? {}) : {};
      const settings = cell.p && !isEmptyObject(cell.p) ? cell.p : {};
      const old = existingByKey.get(cellKey(rowId, columnId));
      const isEmpty = value === null && !formula && isEmptyObject(style) && isEmptyObject(settings);
      if (!old && isEmpty) {
        stats.cells.unchanged++;
        continue;
      }
      if (old && old.value === value && (old.formula ?? null) === formula && same(old.style, style) && same(old.settings, settings)) {
        stats.cells.unchanged++;
        continue;
      }
      const nextVersion = (old?.version ?? 0) + 1;
      upserts.push({
        sheetId,
        rowId,
        columnId,
        value,
        formula,
        style,
        settings,
        version: nextVersion,
        updatedBy: actor.id,
      });
      // An extra worksheet (one vendor's own) never counts as a change of the master: no history, so no "changed" marks or change e-mails.
      if (!sheet.extraForVendorWorkbookId && !firstFill && ((old?.value ?? null) !== value || (old?.formula ?? null) !== formula)) {
        history.push({
          scope: 'MASTER',
          masterWorkbookId: wb.id,
          sheetId,
          rowId,
          columnId,
          oldValue: old?.value ?? null,
          newValue: value,
          oldFormula: old?.formula ?? null,
          newFormula: formula,
          cellVersion: nextVersion,
          source,
          changedBy: actor.id,
          changedByRole: actor.role,
        });
      }
    }
    for (const part of chunks(upserts)) {
      await tx
        .insert(masterCells)
        .values(part)
        .onConflictDoUpdate({
          target: [masterCells.rowId, masterCells.columnId],
          set: {
            value: sql`excluded.value`,
            formula: sql`excluded.formula`,
            style: sql`excluded.style`,
            settings: sql`excluded.settings`,
            version: sql`${masterCells.version} + 1`,
            updatedBy: actor.id,
            updatedAt: now,
          },
        });
    }
    for (const part of chunks(history)) await tx.insert(cellChangeHistory).values(part);
    stats.cells.written = upserts.length;

    // ---- sheet ------------------------------------------------------------------------------
    const revision = sheet.revision + 1;
    await tx.update(masterSheets).set({ config: input.config, revision, updatedAt: now }).where(eq(masterSheets.id, sheetId));
    await touchWorkbook(asDb(tx), wb.id);
    await audit(asDb(tx), actor, meta, {
      action: source === 'IMPORT' ? 'master_sheet.imported' : 'master_sheet.saved',
      entityType: 'master_sheet',
      entityId: sheetId,
      masterWorkbookId: wb.id,
      metadata: { revision, ...stats },
    });
    return { revision, ...stats };
  });
}
