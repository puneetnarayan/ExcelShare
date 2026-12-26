import { and, asc, desc, eq, gt, ilike, isNull, or, sql } from 'drizzle-orm';
import { checkCellValue, type CellScalar, type CellTypeConfig } from '../../shared/cell-values.js';
import type { ColumnDataType } from '../../shared/constants.js';
import type { AdminMasterWorkbook } from '../../shared/schemas/admin.js';
import type { SessionUser } from '../../shared/schemas/auth.js';
import {
  MAX_COLUMNS_PER_SHEET,
  MAX_ROWS_PER_SHEET,
  MAX_SHEETS_PER_WORKBOOK,
  type CreateColumnInput,
  type CreateWorkbookInput,
  type MasterCell,
  type MasterColumn,
  type MasterRow,
  type MasterSheetSummary,
  type SetCellInput,
  type SheetGrid,
  type UpdateColumnInput,
  type UpdateSheetInput,
  type UpdateWorkbookInput,
} from '../../shared/schemas/master-workbook.js';
import { assertTestCodeForChange, assertTestCodeForCreate, testRecordsOnly, TEST_CODE_PREFIX } from '../config/test-records.js';
import type { Database } from '../db/client.js';
import {
  cellChangeHistory,
  masterCells,
  masterColumns,
  masterRows,
  masterSheetImages,
  masterSheets,
  masterWorkbooks,
  procurementCategories,
} from '../db/schema/index.js';
import { orUntilMigrated } from '../db/tolerant.js';
import { conflict, notFound, validationFailed } from '../http/errors.js';
import { recordActivity } from './audit.js';
import { announceVersion, recordVersion, type DescribedChange } from './master-publish.js';
import type { AuditMeta } from './admin.js';
import { isUniqueViolation } from './vendors.js';

/*
 * Master Workbook Engine (Phase 4).
 *
 * Identity rules that vendor workbooks will rely on:
 *  - Every workbook, sheet, column, row and cell has a UUID that is never reused or changed.
 *    Names/headers are labels; order is the integer `position`. Renaming and reordering only
 *    touch those fields. Nothing is ever deleted: "remove" means archive (archived_at), so
 *    history and future vendor references stay valid.
 *  - Structural items carry introduced_version / archived_version. Until a version is
 *    published (a later phase) all edits belong to the WORKING version, current_version + 1.
 *  - Every structural change runs in one transaction that first locks the workbook row, so
 *    concurrent edits to one workbook are serialised and positions can never interleave.
 */

type Tx = Database;
export const asDb = (tx: unknown) => tx as Database;
const iso = (d: Date) => d.toISOString();

export const audit = (db: Database, actor: SessionUser, meta: AuditMeta, entry: Parameters<typeof recordActivity>[1]) =>
  recordActivity(db, {
    actorUserId: actor.id,
    actorRole: actor.role,
    ...meta,
    ...entry,
  });

const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);
export const workingVersion = (wb: { currentVersion: number }) => wb.currentVersion + 1;
const field = (path: string, message: string) => validationFailed([{ path, message }]);

type WorkbookRow = typeof masterWorkbooks.$inferSelect;
type SheetRow = typeof masterSheets.$inferSelect;
type ColumnRow = typeof masterColumns.$inferSelect;

// ------------------------------------------------------------------ column options (jsonb)
interface ColumnOptions {
  choices?: string[];
  defaultValue?: CellScalar;
  currency?: string;
  /** Written by the sheet editor; carried through untouched by the older column endpoints. */
  validation?: unknown;
}
function readOptions(raw: unknown): {
  choices: string[];
  defaultValue: CellScalar;
  currency: string | null;
} {
  const o = (raw ?? {}) as ColumnOptions;
  return {
    choices: Array.isArray(o.choices) ? o.choices.filter((c): c is string => typeof c === 'string') : [],
    defaultValue: o.defaultValue ?? null,
    currency: typeof o.currency === 'string' ? o.currency : null,
  };
}
const typeConfig = (dataType: ColumnDataType, choices: string[]): CellTypeConfig => ({ dataType, choices });

function buildOptions(
  dataType: ColumnDataType,
  input: {
    choices?: string[] | undefined;
    defaultValue?: CellScalar | undefined;
    currency?: string | undefined;
  },
): ColumnOptions {
  const options: ColumnOptions = {};
  if (dataType === 'SELECT') {
    if (!input.choices?.length) throw field('choices', 'A dropdown column needs at least one option');
    options.choices = input.choices;
  }
  if (dataType === 'CURRENCY') options.currency = input.currency ?? 'INR';
  if (input.defaultValue !== undefined && input.defaultValue !== null && input.defaultValue !== '') {
    const check = checkCellValue(typeConfig(dataType, options.choices ?? []), input.defaultValue);
    if (!check.ok) throw field('defaultValue', check.message);
    if (check.value !== null) options.defaultValue = check.value;
  }
  return options;
}

// ------------------------------------------------------------------ mapping
const toColumn = (c: ColumnRow): MasterColumn => {
  const o = readOptions(c.options);
  return {
    id: c.id,
    sheetId: c.sheetId,
    header: c.header,
    position: c.position,
    dataType: c.dataType,
    owner: c.owner,
    isRequired: c.isRequired,
    width: c.width,
    choices: o.choices,
    defaultValue: o.defaultValue,
    currency: o.currency,
    archived: c.archivedAt !== null,
  };
};

// ------------------------------------------------------------------ guarded loaders
/** Locks the workbook row for the rest of the transaction. 404 first so ids do not leak, then the Preview guard. */
export async function lockWorkbook(tx: Tx, id: string, opts: { allowArchived?: boolean } = {}): Promise<WorkbookRow> {
  const [wb] = await tx.select().from(masterWorkbooks).where(eq(masterWorkbooks.id, id)).for('update').limit(1);
  if (!wb) throw notFound('Workbook not found');
  assertTestCodeForChange(wb.code, 'workbook');
  if (wb.status === 'ARCHIVED' && !opts.allowArchived) throw conflict('This workbook is archived. Restore it before editing.');
  return wb;
}

export async function lockSheet(tx: Tx, sheetId: string, opts: { allowArchived?: boolean } = {}): Promise<{ wb: WorkbookRow; sheet: SheetRow }> {
  const [pre] = await tx.select({ workbookId: masterSheets.masterWorkbookId }).from(masterSheets).where(eq(masterSheets.id, sheetId)).limit(1);
  if (!pre) throw notFound('Sheet not found');
  const wb = await lockWorkbook(tx, pre.workbookId);
  const [sheet] = await tx.select().from(masterSheets).where(eq(masterSheets.id, sheetId)).limit(1);
  if (!sheet) throw notFound('Sheet not found');
  if (sheet.archivedAt && !opts.allowArchived) throw conflict('This worksheet is archived. Restore it before editing.');
  return { wb, sheet };
}

async function lockColumn(tx: Tx, columnId: string, opts: { allowArchived?: boolean } = {}) {
  const [pre] = await tx.select({ sheetId: masterColumns.sheetId }).from(masterColumns).where(eq(masterColumns.id, columnId)).limit(1);
  if (!pre) throw notFound('Column not found');
  const { wb, sheet } = await lockSheet(tx, pre.sheetId);
  const [column] = await tx.select().from(masterColumns).where(eq(masterColumns.id, columnId)).limit(1);
  if (!column) throw notFound('Column not found');
  if (column.archivedAt && !opts.allowArchived) throw conflict('This column is archived. Restore it before editing.');
  return { wb, sheet, column };
}

async function lockRow(tx: Tx, rowId: string, opts: { allowArchived?: boolean } = {}) {
  const [pre] = await tx.select({ sheetId: masterRows.sheetId }).from(masterRows).where(eq(masterRows.id, rowId)).limit(1);
  if (!pre) throw notFound('Row not found');
  const { wb, sheet } = await lockSheet(tx, pre.sheetId);
  const [row] = await tx.select().from(masterRows).where(eq(masterRows.id, rowId)).limit(1);
  if (!row) throw notFound('Row not found');
  if (row.archivedAt && !opts.allowArchived) throw conflict('This row is archived. Restore it before editing.');
  return { wb, sheet, row };
}

export const touchWorkbook = (tx: Tx, id: string) => tx.update(masterWorkbooks).set({ updatedAt: new Date() }).where(eq(masterWorkbooks.id, id));

/** Archived items may only be restored while their archive belongs to the unpublished working version. */
function assertRestorable(wb: { currentVersion: number }, archivedVersion: number | null) {
  if (archivedVersion !== null && archivedVersion <= wb.currentVersion) {
    throw conflict('This item was archived in a published version and cannot be restored.');
  }
}

// ------------------------------------------------------------------ ordering
/** Rewrites positions 0..n-1 for exactly the given ids, in one statement (ids themselves never change). */
export async function applyOrder(tx: Tx, table: 'master_sheets' | 'master_columns' | 'master_rows', ids: string[]) {
  const values = sql.join(
    ids.map((id, i) => sql`(${id}::uuid, ${i}::int)`),
    sql`, `,
  );
  await tx.execute(
    sql`update ${sql.identifier(table)} as t set position = v.pos, updated_at = now() from (values ${values}) as v(id, pos) where t.id = v.id`,
  );
}

function assertSameSet(requested: string[], active: string[], what: string) {
  const dup = new Set(requested).size !== requested.length;
  const same = !dup && requested.length === active.length && requested.every((id) => active.includes(id));
  if (!same) throw conflict(`The ${what} list is out of date. Reload and try again.`);
}

const nextPosition = (max: number | null) => (max === null ? 0 : max + 1);

// ================================================================== workbooks
const workbookSelect = {
  id: masterWorkbooks.id,
  code: masterWorkbooks.code,
  name: masterWorkbooks.name,
  description: masterWorkbooks.description,
  status: masterWorkbooks.status,
  currentVersion: masterWorkbooks.currentVersion,
  createdAt: masterWorkbooks.createdAt,
  updatedAt: masterWorkbooks.updatedAt,
  archivedAt: masterWorkbooks.archivedAt,
  categoryId: procurementCategories.id,
  categoryCode: procurementCategories.code,
  categoryName: procurementCategories.name,
  departmentName: sql<string>`coalesce((select d.name from departments d where d.id = ${procurementCategories.departmentId}), '')`,
  sheetCount: sql<number>`(select count(*)::int from ${masterSheets} where ${masterSheets.masterWorkbookId} = ${masterWorkbooks.id} and ${masterSheets.archivedAt} is null and ${masterSheets.extraForVendorWorkbookId} is null)`,
};
const toWorkbook = (
  r: Omit<AdminMasterWorkbook, 'createdAt' | 'updatedAt' | 'archivedAt'> & {
    createdAt: Date;
    updatedAt: Date;
    archivedAt: Date | null;
  },
): AdminMasterWorkbook => ({
  ...r,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
  archivedAt: r.archivedAt ? iso(r.archivedAt) : null,
});

export async function listMasterWorkbooks(
  db: Database,
  filter: {
    q?: string | undefined;
    status?: string | undefined;
    categoryId?: string | undefined;
  } = {},
  departmentId: string | null = null,
): Promise<AdminMasterWorkbook[]> {
  const conditions = [];
  if (departmentId) conditions.push(eq(procurementCategories.departmentId, departmentId));
  if (filter.status === 'ALL') {
    /* everything */
  } else if (filter.status) conditions.push(eq(masterWorkbooks.status, filter.status as WorkbookRow['status']));
  else conditions.push(sql`${masterWorkbooks.status} <> 'ARCHIVED'`);
  if (filter.categoryId) conditions.push(eq(masterWorkbooks.categoryId, filter.categoryId));
  if (filter.q) {
    const pattern = `%${escapeLike(filter.q)}%`;
    conditions.push(or(ilike(masterWorkbooks.name, pattern), ilike(masterWorkbooks.code, pattern), ilike(masterWorkbooks.description, pattern)));
  }
  const rows = await db
    .select(workbookSelect)
    .from(masterWorkbooks)
    .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(masterWorkbooks.updatedAt))
    .limit(500);
  return rows.map(toWorkbook);
}

async function getWorkbookRow(db: Database, id: string): Promise<AdminMasterWorkbook> {
  const [row] = await db
    .select(workbookSelect)
    .from(masterWorkbooks)
    .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
    .where(eq(masterWorkbooks.id, id))
    .limit(1);
  if (!row) throw notFound('Workbook not found');
  return toWorkbook(row);
}

async function listSheetSummaries(db: Database, workbookId: string): Promise<MasterSheetSummary[]> {
  const sheets = await db
    .select()
    .from(masterSheets)
    .where(and(eq(masterSheets.masterWorkbookId, workbookId), isNull(masterSheets.extraForVendorWorkbookId)))
    .orderBy(asc(masterSheets.position), asc(masterSheets.createdAt));
  if (!sheets.length) return [];
  const sheetIds = sheets.map((s) => s.id);
  const [cols, rows, withPictures] = await Promise.all([
    db
      .select({ sheetId: masterColumns.sheetId, n: sql<number>`count(*)::int` })
      .from(masterColumns)
      .where(and(isNull(masterColumns.archivedAt), sql`${masterColumns.sheetId} in ${sheetIds}`))
      .groupBy(masterColumns.sheetId),
    db
      .select({ sheetId: masterRows.sheetId, n: sql<number>`count(*)::int` })
      .from(masterRows)
      .where(and(isNull(masterRows.archivedAt), sql`${masterRows.sheetId} in ${sheetIds}`))
      .groupBy(masterRows.sheetId),
    orUntilMigrated<{ sheetId: string }[] | null>(
      () => db.selectDistinct({ sheetId: masterSheetImages.masterSheetId }).from(masterSheetImages).where(sql`${masterSheetImages.masterSheetId} in ${sheetIds}`),
      async () => null,
    ),
  ]);
  const pictured = withPictures && new Set(withPictures.map((p) => p.sheetId));
  const colCount = new Map(cols.map((c) => [c.sheetId, c.n]));
  const rowCount = new Map(rows.map((r) => [r.sheetId, r.n]));
  return sheets.map((s) => ({ ...toSheetSummary(s, colCount.get(s.id) ?? 0, rowCount.get(s.id) ?? 0), ...(pictured ? { pictures: pictured.has(s.id) } : {}) }));
}
const toSheetSummary = (s: SheetRow, columnCount: number, rowCount: number): MasterSheetSummary => ({
  id: s.id,
  workbookId: s.masterWorkbookId,
  name: s.name,
  position: s.position,
  archived: s.archivedAt !== null,
  columnCount,
  rowCount,
});

export async function getWorkbook(db: Database, id: string) {
  const workbook = await getWorkbookRow(db, id);
  return { workbook, sheets: await listSheetSummaries(db, id) };
}

const DEFAULT_SHEET_NAME = 'Sheet 1';

function slugCode(name: string): string {
  const slug = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
  return slug || 'WORKBOOK';
}

export async function createWorkbook(db: Database, input: CreateWorkbookInput, actor: SessionUser, meta: AuditMeta) {
  const [category] = await db.select().from(procurementCategories).where(eq(procurementCategories.id, input.categoryId)).limit(1);
  if (!category) throw field('categoryId', 'Category does not exist');
  if (category.status !== 'ACTIVE') throw conflict('This category is archived. Choose an active category.');

  const slug = slugCode(input.name);
  // Avoid "PLC_PLC_..." when the name already starts with the category code.
  let base = (slug.startsWith(`${category.code}_`) ? slug : `${category.code}_${slug}`).slice(0, 48);
  if (testRecordsOnly() && !base.toUpperCase().startsWith(TEST_CODE_PREFIX)) base = `${TEST_CODE_PREFIX}${base}`.slice(0, 52);
  assertTestCodeForCreate(base, 'workbook');

  for (let attempt = 1; attempt <= 25; attempt++) {
    const code = attempt === 1 ? base : `${base}_${attempt}`;
    try {
      const id = await db.transaction(async (tx) => {
        const [wb] = await tx
          .insert(masterWorkbooks)
          .values({
            categoryId: category.id,
            code,
            name: input.name,
            description: input.description ?? null,
            createdBy: actor.id,
          })
          .returning({ id: masterWorkbooks.id });
        // A first worksheet makes the new workbook immediately editable.
        await tx.insert(masterSheets).values({
          masterWorkbookId: wb!.id,
          name: DEFAULT_SHEET_NAME,
          position: 0,
          introducedVersion: 1,
        });
        await audit(asDb(tx), actor, meta, {
          action: 'master_workbook.created',
          entityType: 'master_workbook',
          entityId: wb!.id,
          masterWorkbookId: wb!.id,
          metadata: { code, name: input.name, categoryCode: category.code },
        });
        return wb!.id;
      });
      return getWorkbook(db, id);
    } catch (err) {
      if (!isUniqueViolation(err) || attempt === 25) {
        if (isUniqueViolation(err)) throw conflict('Could not generate a unique workbook code. Try a different name.');
        throw err;
      }
    }
  }
  throw conflict('Could not generate a unique workbook code. Try a different name.');
}

export async function updateWorkbook(db: Database, id: string, input: UpdateWorkbookInput, actor: SessionUser, meta: AuditMeta) {
  let published: { version: number; changes: DescribedChange[] } | null = null;
  await db.transaction(async (tx) => {
    const wb = await lockWorkbook(asDb(tx), id, {
      allowArchived: input.archived === false,
    });
    const patch: Partial<typeof masterWorkbooks.$inferInsert> = {
      updatedAt: new Date(),
    };
    const changed: string[] = [];
    const editing = input.name !== undefined || input.code !== undefined || input.description !== undefined || input.categoryId !== undefined;
    if (editing && wb.status === 'ARCHIVED' && input.archived !== false) throw conflict('This workbook is archived. Restore it before editing.');
    if (input.name !== undefined) {
      patch.name = input.name;
      changed.push('name');
    }
    if (input.code !== undefined && input.code !== wb.code) {
      assertTestCodeForCreate(input.code, 'workbook');
      patch.code = input.code;
      changed.push('code');
    }
    if (input.description !== undefined) {
      patch.description = input.description;
      changed.push('description');
    }
    if (input.categoryId !== undefined && input.categoryId !== wb.categoryId) {
      const [cat] = await tx.select().from(procurementCategories).where(eq(procurementCategories.id, input.categoryId)).limit(1);
      if (!cat) throw field('categoryId', 'Category does not exist');
      if (cat.status !== 'ACTIVE') throw conflict('This category is archived. Choose an active category.');
      patch.categoryId = cat.id;
      changed.push('category');
    }
    let action = 'master_workbook.updated';
    if (input.publish === true) {
      if (wb.status === 'ARCHIVED') throw conflict('This workbook is archived. Restore it before publishing.');
      patch.status = 'PUBLISHED';
      patch.currentVersion = workingVersion(wb);
      action = 'master_workbook.published';
      changed.push(`version ${patch.currentVersion}`);
      published = { version: patch.currentVersion, changes: await recordVersion(asDb(tx), id, patch.currentVersion, actor.id) };
    } else if (input.publish === false) {
      if (wb.status !== 'PUBLISHED') throw conflict('Only a published workbook can be unpublished.');
      patch.status = 'DRAFT';
      action = 'master_workbook.unpublished';
    } else if (input.archived === true && wb.status !== 'ARCHIVED') {
      patch.status = 'ARCHIVED';
      patch.archivedAt = new Date();
      action = 'master_workbook.archived';
    } else if (input.archived === false && wb.status === 'ARCHIVED') {
      patch.status = wb.currentVersion > 0 ? 'PUBLISHED' : 'DRAFT';
      patch.archivedAt = null;
      action = 'master_workbook.restored';
    }
    try {
      await tx.update(masterWorkbooks).set(patch).where(eq(masterWorkbooks.id, id));
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict('Another workbook already uses this code.');
      throw err;
    }
    await audit(asDb(tx), actor, meta, {
      action,
      entityType: 'master_workbook',
      entityId: id,
      masterWorkbookId: id,
      metadata: { fields: changed },
    });
  });
  const pub = published as { version: number; changes: DescribedChange[] } | null;
  if (pub) await announceVersion(db, id, pub.version, pub.changes);
  return getWorkbook(db, id);
}

// ================================================================== sheets
export async function createSheet(db: Database, workbookId: string, input: { name: string }, actor: SessionUser, meta: AuditMeta) {
  try {
    const sheetId = await db.transaction(async (tx) => {
      const wb = await lockWorkbook(asDb(tx), workbookId);
      const [stats] = await tx
        .select({
          active: sql<number>`count(*) filter (where ${masterSheets.archivedAt} is null and ${masterSheets.extraForVendorWorkbookId} is null)::int`,
          maxPos: sql<number | null>`max(${masterSheets.position})`,
        })
        .from(masterSheets)
        .where(eq(masterSheets.masterWorkbookId, workbookId));
      if ((stats?.active ?? 0) >= MAX_SHEETS_PER_WORKBOOK) throw conflict(`A workbook can have at most ${MAX_SHEETS_PER_WORKBOOK} worksheets.`);
      const [sheet] = await tx
        .insert(masterSheets)
        .values({
          masterWorkbookId: workbookId,
          name: input.name,
          position: nextPosition(stats?.maxPos ?? null),
          introducedVersion: workingVersion(wb),
        })
        .returning({ id: masterSheets.id });
      await touchWorkbook(asDb(tx), workbookId);
      await audit(asDb(tx), actor, meta, {
        action: 'master_sheet.created',
        entityType: 'master_sheet',
        entityId: sheet!.id,
        masterWorkbookId: workbookId,
        metadata: { name: input.name },
      });
      return sheet!.id;
    });
    return getWorkbook(db, workbookId).then((w) => ({ ...w, sheetId }));
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('A worksheet with this name already exists in the workbook');
    throw err;
  }
}

export async function updateSheet(db: Database, sheetId: string, input: UpdateSheetInput, actor: SessionUser, meta: AuditMeta) {
  let workbookId = '';
  try {
    await db.transaction(async (tx) => {
      const { wb, sheet } = await lockSheet(asDb(tx), sheetId, {
        allowArchived: input.archived === false,
      });
      workbookId = wb.id;
      if (sheet.archivedAt && input.archived !== false && input.name !== undefined)
        throw conflict('This worksheet is archived. Restore it before editing.');
      const patch: Partial<typeof masterSheets.$inferInsert> = {
        updatedAt: new Date(),
      };
      const changed: string[] = [];
      if (input.name !== undefined) {
        patch.name = input.name;
        changed.push('name');
      }
      let action = 'master_sheet.updated';
      if (input.archived === true && !sheet.archivedAt) {
        patch.archivedAt = new Date();
        patch.archivedVersion = workingVersion(wb);
        action = 'master_sheet.archived';
      } else if (input.archived === false && sheet.archivedAt) {
        assertRestorable(wb, sheet.archivedVersion);
        const [{ maxPos } = { maxPos: null }] = await tx
          .select({ maxPos: sql<number | null>`max(${masterSheets.position})` })
          .from(masterSheets)
          .where(eq(masterSheets.masterWorkbookId, wb.id));
        patch.archivedAt = null;
        patch.archivedVersion = null;
        patch.position = nextPosition(maxPos);
        action = 'master_sheet.restored';
      }
      await tx.update(masterSheets).set(patch).where(eq(masterSheets.id, sheetId));
      await touchWorkbook(asDb(tx), wb.id);
      await audit(asDb(tx), actor, meta, {
        action,
        entityType: 'master_sheet',
        entityId: sheetId,
        masterWorkbookId: wb.id,
        metadata: { fields: changed },
      });
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('A worksheet with this name already exists in the workbook');
    throw err;
  }
  return getWorkbook(db, workbookId);
}

export async function reorderSheets(db: Database, workbookId: string, ids: string[], actor: SessionUser, meta: AuditMeta) {
  await db.transaction(async (tx) => {
    await lockWorkbook(asDb(tx), workbookId);
    const active = await tx
      .select({ id: masterSheets.id })
      .from(masterSheets)
      .where(and(eq(masterSheets.masterWorkbookId, workbookId), isNull(masterSheets.archivedAt), isNull(masterSheets.extraForVendorWorkbookId)));
    assertSameSet(
      ids,
      active.map((s) => s.id),
      'worksheet',
    );
    await applyOrder(asDb(tx), 'master_sheets', ids);
    await touchWorkbook(asDb(tx), workbookId);
    await audit(asDb(tx), actor, meta, {
      action: 'master_sheet.reordered',
      entityType: 'master_workbook',
      entityId: workbookId,
      masterWorkbookId: workbookId,
      metadata: { count: ids.length },
    });
  });
  return getWorkbook(db, workbookId);
}

// ================================================================== grid (read)
export async function getSheetGrid(db: Database, sheetId: string, opts: { includeArchived?: boolean } = {}): Promise<SheetGrid> {
  const [sheet] = await db.select().from(masterSheets).where(eq(masterSheets.id, sheetId)).limit(1);
  if (!sheet) throw notFound('Sheet not found');
  const [wb] = await db
    .select({ status: masterWorkbooks.status })
    .from(masterWorkbooks)
    .where(eq(masterWorkbooks.id, sheet.masterWorkbookId))
    .limit(1);
  const withArchived = opts.includeArchived === true;
  const [cols, rows, cells] = await Promise.all([
    db
      .select()
      .from(masterColumns)
      .where(and(eq(masterColumns.sheetId, sheetId), withArchived ? gt(masterColumns.introducedVersion, 0) : isNull(masterColumns.archivedAt)))
      .orderBy(asc(masterColumns.position), asc(masterColumns.createdAt)),
    db
      .select()
      .from(masterRows)
      .where(and(eq(masterRows.sheetId, sheetId), withArchived ? gt(masterRows.introducedVersion, 0) : isNull(masterRows.archivedAt)))
      .orderBy(asc(masterRows.position), asc(masterRows.createdAt)),
    db
      .select({
        rowId: masterCells.rowId,
        columnId: masterCells.columnId,
        value: masterCells.value,
        version: masterCells.version,
      })
      .from(masterCells)
      .where(eq(masterCells.sheetId, sheetId)),
  ]);
  const colIds = new Set(cols.map((c) => c.id));
  const byRow = new Map<string, Record<string, MasterCell>>();
  for (const c of cells) {
    if (!colIds.has(c.columnId)) continue;
    const m = byRow.get(c.rowId) ?? {};
    m[c.columnId] = { value: c.value, version: c.version };
    byRow.set(c.rowId, m);
  }
  const outRows: MasterRow[] = rows.map((r) => ({
    id: r.id,
    sheetId: r.sheetId,
    position: r.position,
    archived: r.archivedAt !== null,
    cells: byRow.get(r.id) ?? {},
  }));
  const [activeCols, activeRows] = [cols.filter((c) => !c.archivedAt).length, rows.filter((r) => !r.archivedAt).length];
  return {
    sheet: toSheetSummary(sheet, activeCols, activeRows),
    workbookStatus: wb?.status ?? 'DRAFT',
    columns: cols.map(toColumn),
    rows: outRows,
    limits: { columns: MAX_COLUMNS_PER_SHEET, rows: MAX_ROWS_PER_SHEET },
  };
}

// ================================================================== columns
async function writeHistory(
  tx: Tx,
  entry: {
    wb: WorkbookRow;
    sheetId: string;
    rowId: string;
    columnId: string;
    oldValue: CellScalar;
    newValue: CellScalar;
    cellVersion: number;
    actor: SessionUser;
  },
) {
  await tx.insert(cellChangeHistory).values({
    scope: 'MASTER',
    masterWorkbookId: entry.wb.id,
    sheetId: entry.sheetId,
    rowId: entry.rowId,
    columnId: entry.columnId,
    oldValue: entry.oldValue,
    newValue: entry.newValue,
    cellVersion: entry.cellVersion,
    source: 'UI',
    changedBy: entry.actor.id,
    changedByRole: entry.actor.role,
  });
}

export async function createColumn(db: Database, sheetId: string, input: CreateColumnInput, actor: SessionUser, meta: AuditMeta) {
  const columnId = await db.transaction(async (tx) => {
    const { wb, sheet } = await lockSheet(asDb(tx), sheetId);
    const [stats] = await tx
      .select({
        active: sql<number>`count(*) filter (where ${masterColumns.archivedAt} is null)::int`,
        maxPos: sql<number | null>`max(${masterColumns.position})`,
      })
      .from(masterColumns)
      .where(eq(masterColumns.sheetId, sheetId));
    if ((stats?.active ?? 0) >= MAX_COLUMNS_PER_SHEET) throw conflict(`A worksheet can have at most ${MAX_COLUMNS_PER_SHEET} columns.`);
    const options = buildOptions(input.dataType, input);
    const [col] = await tx
      .insert(masterColumns)
      .values({
        sheetId,
        header: input.header,
        position: nextPosition(stats?.maxPos ?? null),
        dataType: input.dataType,
        owner: input.owner,
        isRequired: input.isRequired,
        ...(input.width !== undefined ? { width: input.width } : {}),
        options: options as Record<string, unknown>,
        introducedVersion: workingVersion(wb),
      })
      .returning({ id: masterColumns.id });

    // A default value fills the cells of rows that already exist, so the column is consistent.
    if (options.defaultValue !== undefined) {
      const rows = await tx
        .select({ id: masterRows.id })
        .from(masterRows)
        .where(and(eq(masterRows.sheetId, sheetId), isNull(masterRows.archivedAt)));
      for (const r of rows) {
        await tx.insert(masterCells).values({
          sheetId: sheet.id,
          rowId: r.id,
          columnId: col!.id,
          value: options.defaultValue,
          updatedBy: actor.id,
        });
        await writeHistory(asDb(tx), {
          wb,
          sheetId,
          rowId: r.id,
          columnId: col!.id,
          oldValue: null,
          newValue: options.defaultValue,
          cellVersion: 1,
          actor,
        });
      }
    }
    await touchWorkbook(asDb(tx), wb.id);
    await audit(asDb(tx), actor, meta, {
      action: 'master_column.created',
      entityType: 'master_column',
      entityId: col!.id,
      masterWorkbookId: wb.id,
      metadata: {
        sheetId,
        header: input.header,
        dataType: input.dataType,
        owner: input.owner,
      },
    });
    return col!.id;
  });
  return getColumn(db, columnId);
}

async function getColumn(db: Database, id: string): Promise<MasterColumn> {
  const [c] = await db.select().from(masterColumns).where(eq(masterColumns.id, id)).limit(1);
  if (!c) throw notFound('Column not found');
  return toColumn(c);
}

export async function updateColumn(db: Database, columnId: string, input: UpdateColumnInput, actor: SessionUser, meta: AuditMeta) {
  await db.transaction(async (tx) => {
    const { wb, sheet, column } = await lockColumn(asDb(tx), columnId, {
      allowArchived: input.archived === false,
    });
    const patch: Partial<typeof masterColumns.$inferInsert> = {
      updatedAt: new Date(),
    };
    const changed: string[] = [];
    let action = 'master_column.updated';

    const restoring = input.archived === false && column.archivedAt !== null;
    const archiving = input.archived === true && column.archivedAt === null;
    const editing = Object.keys(input).some((k) => k !== 'archived');
    if (column.archivedAt && !restoring && editing) throw conflict('This column is archived. Restore it before editing.');

    if (editing && !archiving) {
      const current = readOptions(column.options);
      const nextType = input.dataType ?? column.dataType;
      const nextChoices = input.choices ?? current.choices;
      const options = buildOptions(nextType, {
        choices: nextChoices,
        // A default that no longer fits a changed type/option list is dropped unless re-supplied.
        defaultValue: input.defaultValue !== undefined ? input.defaultValue : input.dataType || input.choices ? undefined : current.defaultValue,
        currency: input.currency ?? current.currency ?? undefined,
      });
      const typeChanged = nextType !== column.dataType;
      const choicesChanged = nextType === 'SELECT' && JSON.stringify(nextChoices) !== JSON.stringify(current.choices);
      if (typeChanged || choicesChanged) {
        // Never silently corrupt existing data: every stored value must remain valid.
        const values = await tx
          .select({
            id: masterCells.id,
            rowId: masterCells.rowId,
            value: masterCells.value,
            version: masterCells.version,
          })
          .from(masterCells)
          .where(eq(masterCells.columnId, columnId));
        const cfg = typeConfig(nextType, nextChoices);
        const bad = values.filter((v) => v.value !== null && !checkCellValue(cfg, v.value).ok).length;
        if (bad > 0)
          throw conflict(
            `${bad} existing value(s) in this column would not be valid as ${nextType.toLowerCase().replace('_', ' ')}. Fix or clear them first.`,
            { invalidValues: bad },
          );
        if (typeChanged) {
          // Values whose stored form differs under the new type are normalised (e.g. text "12" -> number 12),
          // each with a version bump and a history entry, so nothing changes silently.
          for (const v of values) {
            if (v.value === null) continue;
            const norm = checkCellValue(cfg, v.value);
            if (norm.ok && norm.value !== v.value) {
              await tx
                .update(masterCells)
                .set({
                  value: norm.value,
                  version: v.version + 1,
                  updatedBy: actor.id,
                  updatedAt: new Date(),
                })
                .where(eq(masterCells.id, v.id));
              await writeHistory(asDb(tx), {
                wb,
                sheetId: sheet.id,
                rowId: v.rowId,
                columnId,
                oldValue: v.value,
                newValue: norm.value,
                cellVersion: v.version + 1,
                actor,
              });
            }
          }
        }
      }
      if (input.header !== undefined) {
        patch.header = input.header;
        changed.push('header');
      }
      if (typeChanged) {
        patch.dataType = nextType;
        changed.push('dataType');
      }
      if (input.owner !== undefined) {
        patch.owner = input.owner;
        changed.push('owner');
      }
      if (input.isRequired !== undefined) {
        patch.isRequired = input.isRequired;
        changed.push('isRequired');
      }
      if (input.width !== undefined) {
        patch.width = input.width;
        changed.push('width');
      }
      if (typeChanged || choicesChanged || input.defaultValue !== undefined || input.currency !== undefined) {
        const keep = (column.options as ColumnOptions | null)?.validation;
        patch.options = (keep ? { ...options, validation: keep } : options) as Record<string, unknown>;
        changed.push('options');
      }
    }
    if (archiving) {
      patch.archivedAt = new Date();
      patch.archivedVersion = workingVersion(wb);
      action = 'master_column.archived';
    } else if (restoring) {
      assertRestorable(wb, column.archivedVersion);
      const [{ maxPos } = { maxPos: null }] = await tx
        .select({ maxPos: sql<number | null>`max(${masterColumns.position})` })
        .from(masterColumns)
        .where(eq(masterColumns.sheetId, sheet.id));
      patch.archivedAt = null;
      patch.archivedVersion = null;
      patch.position = nextPosition(maxPos);
      action = 'master_column.restored';
    }
    await tx.update(masterColumns).set(patch).where(eq(masterColumns.id, columnId));
    await touchWorkbook(asDb(tx), wb.id);
    await audit(asDb(tx), actor, meta, {
      action,
      entityType: 'master_column',
      entityId: columnId,
      masterWorkbookId: wb.id,
      metadata: { sheetId: sheet.id, fields: changed },
    });
  });
  return getColumn(db, columnId);
}

export async function reorderColumns(db: Database, sheetId: string, ids: string[], actor: SessionUser, meta: AuditMeta) {
  await db.transaction(async (tx) => {
    const { wb } = await lockSheet(asDb(tx), sheetId);
    const active = await tx
      .select({ id: masterColumns.id })
      .from(masterColumns)
      .where(and(eq(masterColumns.sheetId, sheetId), isNull(masterColumns.archivedAt)));
    assertSameSet(
      ids,
      active.map((c) => c.id),
      'column',
    );
    await applyOrder(asDb(tx), 'master_columns', ids);
    await touchWorkbook(asDb(tx), wb.id);
    await audit(asDb(tx), actor, meta, {
      action: 'master_column.reordered',
      entityType: 'master_sheet',
      entityId: sheetId,
      masterWorkbookId: wb.id,
      metadata: { count: ids.length },
    });
  });
  return getSheetGrid(db, sheetId);
}

// ================================================================== rows
export async function createRows(db: Database, sheetId: string, count: number, actor: SessionUser, meta: AuditMeta) {
  const rowIds = await db.transaction(async (tx) => {
    const { wb, sheet } = await lockSheet(asDb(tx), sheetId);
    const [stats] = await tx
      .select({
        active: sql<number>`count(*) filter (where ${masterRows.archivedAt} is null)::int`,
        maxPos: sql<number | null>`max(${masterRows.position})`,
      })
      .from(masterRows)
      .where(eq(masterRows.sheetId, sheetId));
    if ((stats?.active ?? 0) + count > MAX_ROWS_PER_SHEET) throw conflict(`A worksheet can have at most ${MAX_ROWS_PER_SHEET} rows.`);
    const columns = await tx
      .select()
      .from(masterColumns)
      .where(and(eq(masterColumns.sheetId, sheetId), isNull(masterColumns.archivedAt)));
    const defaults = columns.map((c) => ({ id: c.id, value: readOptions(c.options).defaultValue })).filter((d) => d.value !== null);
    const start = nextPosition(stats?.maxPos ?? null);
    const created: string[] = [];
    for (let i = 0; i < count; i++) {
      const [row] = await tx
        .insert(masterRows)
        .values({
          sheetId,
          position: start + i,
          introducedVersion: workingVersion(wb),
        })
        .returning({ id: masterRows.id });
      created.push(row!.id);
      for (const d of defaults) {
        await tx.insert(masterCells).values({
          sheetId: sheet.id,
          rowId: row!.id,
          columnId: d.id,
          value: d.value,
          updatedBy: actor.id,
        });
        await writeHistory(asDb(tx), {
          wb,
          sheetId,
          rowId: row!.id,
          columnId: d.id,
          oldValue: null,
          newValue: d.value,
          cellVersion: 1,
          actor,
        });
      }
    }
    await touchWorkbook(asDb(tx), wb.id);
    await audit(asDb(tx), actor, meta, {
      action: 'master_row.created',
      entityType: 'master_sheet',
      entityId: sheetId,
      masterWorkbookId: wb.id,
      metadata: { count, rowIds: created.slice(0, 20) },
    });
    return created;
  });
  return { rowIds, grid: await getSheetGrid(db, sheetId) };
}

export async function updateRow(db: Database, rowId: string, input: { archived: boolean }, actor: SessionUser, meta: AuditMeta) {
  const sheetId = await db.transaction(async (tx) => {
    const { wb, sheet, row } = await lockRow(asDb(tx), rowId, {
      allowArchived: input.archived === false,
    });
    const patch: Partial<typeof masterRows.$inferInsert> = {
      updatedAt: new Date(),
    };
    let action = 'master_row.updated';
    if (input.archived && !row.archivedAt) {
      patch.archivedAt = new Date();
      patch.archivedVersion = workingVersion(wb);
      action = 'master_row.archived';
    } else if (!input.archived && row.archivedAt) {
      assertRestorable(wb, row.archivedVersion);
      const [{ maxPos } = { maxPos: null }] = await tx
        .select({ maxPos: sql<number | null>`max(${masterRows.position})` })
        .from(masterRows)
        .where(eq(masterRows.sheetId, sheet.id));
      patch.archivedAt = null;
      patch.archivedVersion = null;
      patch.position = nextPosition(maxPos);
      action = 'master_row.restored';
    }
    await tx.update(masterRows).set(patch).where(eq(masterRows.id, rowId));
    await touchWorkbook(asDb(tx), wb.id);
    await audit(asDb(tx), actor, meta, {
      action,
      entityType: 'master_row',
      entityId: rowId,
      masterWorkbookId: wb.id,
      metadata: { sheetId: sheet.id },
    });
    return sheet.id;
  });
  return getSheetGrid(db, sheetId);
}

export async function reorderRows(db: Database, sheetId: string, ids: string[], actor: SessionUser, meta: AuditMeta) {
  await db.transaction(async (tx) => {
    const { wb } = await lockSheet(asDb(tx), sheetId);
    const active = await tx
      .select({ id: masterRows.id })
      .from(masterRows)
      .where(and(eq(masterRows.sheetId, sheetId), isNull(masterRows.archivedAt)));
    assertSameSet(
      ids,
      active.map((r) => r.id),
      'row',
    );
    await applyOrder(asDb(tx), 'master_rows', ids);
    await touchWorkbook(asDb(tx), wb.id);
    await audit(asDb(tx), actor, meta, {
      action: 'master_row.reordered',
      entityType: 'master_sheet',
      entityId: sheetId,
      masterWorkbookId: wb.id,
      metadata: { count: ids.length },
    });
  });
  return getSheetGrid(db, sheetId);
}

// ================================================================== cells
/**
 * Sets one cell. The row and column ids in the URL are the cell's identity: this never
 * creates, moves or renumbers a row or column. Every change is appended to cell_change_history.
 */
export async function setCell(db: Database, rowId: string, columnId: string, input: SetCellInput, actor: SessionUser) {
  try {
    return await db.transaction(async (tx) => {
      const { wb, sheet, row } = await lockRow(asDb(tx), rowId);
      const [column] = await tx.select().from(masterColumns).where(eq(masterColumns.id, columnId)).limit(1);
      // A column of another sheet is reported as not found: ids of other sheets are not revealed.
      if (!column || column.sheetId !== sheet.id) throw notFound('Column not found');
      if (column.archivedAt) throw conflict('This column is archived. Restore it before editing.');

      const options = readOptions(column.options);
      const check = checkCellValue(typeConfig(column.dataType, options.choices), input.value);
      if (!check.ok) throw field('value', check.message);

      const [existing] = await tx
        .select()
        .from(masterCells)
        .where(and(eq(masterCells.rowId, row.id), eq(masterCells.columnId, column.id)))
        .limit(1);
      const currentVersion = existing?.version ?? 0;
      if (input.expectedVersion !== undefined && input.expectedVersion !== currentVersion) {
        throw conflict('This cell was changed by someone else. Reload to see the latest value.', {
          currentVersion,
          currentValue: existing?.value ?? null,
        });
      }
      if ((existing?.value ?? null) === check.value) return { value: check.value, version: currentVersion, changed: false };

      const nextVersion = currentVersion + 1;
      if (existing) {
        await tx
          .update(masterCells)
          .set({
            value: check.value,
            version: nextVersion,
            updatedBy: actor.id,
            updatedAt: new Date(),
          })
          .where(eq(masterCells.id, existing.id));
      } else {
        await tx.insert(masterCells).values({
          sheetId: sheet.id,
          rowId: row.id,
          columnId: column.id,
          value: check.value,
          version: nextVersion,
          updatedBy: actor.id,
        });
      }
      await writeHistory(asDb(tx), {
        wb,
        sheetId: sheet.id,
        rowId: row.id,
        columnId: column.id,
        oldValue: existing?.value ?? null,
        newValue: check.value,
        cellVersion: nextVersion,
        actor,
      });
      await touchWorkbook(asDb(tx), wb.id);
      return { value: check.value, version: nextVersion, changed: true };
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('This cell was changed by someone else. Reload to see the latest value.');
    throw err;
  }
}
