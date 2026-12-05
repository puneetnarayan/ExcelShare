import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let adminCookie: string;
let vendorCookie: string;
let vendorAdminCookie: string;
let categoryId: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  const method = init.method ?? 'GET';
  const headers = new Headers({ host: 'bhq.example.test', 'x-forwarded-proto': 'https' });
  if (init.cookie) headers.set('cookie', init.cookie);
  if (method !== 'GET') headers.set('origin', ORIGIN);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  const hit = resolveRoute(new URL(ORIGIN + path).pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  return hit.route.handle(new Request(ORIGIN + path, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }), openDb, hit.params);
}
async function login(email: string, password: string) {
  const res = await call('/api/auth/login', { method: 'POST', body: { email, password } });
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}
/** Admin call: returns { status, body }. */
async function admin(path: string, method = 'GET', body?: unknown) {
  const res = await call(path, { method, ...(body === undefined ? {} : { body }), cookie: adminCookie });
  return { status: res.status, body: (await res.json()) as any };
}
const ok = async (p: ReturnType<typeof admin>, status = 200) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  await seedBasics(db);
  adminCookie = await login('admin@example.test', ADMIN_PASSWORD);
  vendorCookie = await login('user@abb.example.test', VENDOR_PASSWORD);
  vendorAdminCookie = await login('user@siemens.example.test', VENDOR_PASSWORD);
  categoryId = (await ok(admin('/api/admin/categories', 'POST', { code: 'PLC', name: 'PLC' }), 201)).category.id;
});
afterAll(() => t.close());
afterEach(() => vi.unstubAllEnvs());

async function newWorkbook(name = 'PLC Master', extra: Record<string, unknown> = {}) {
  const b = await ok(admin('/api/admin/master-workbooks', 'POST', { name, categoryId, ...extra }), 201);
  return { workbook: b.workbook as any, sheet: b.sheets[0] as any };
}
async function newColumn(sheetId: string, body: Record<string, unknown>) {
  return (await ok(admin(`/api/admin/sheets/${sheetId}/columns`, 'POST', body), 201)).column as any;
}
async function addRows(sheetId: string, count = 1) {
  return (await ok(admin(`/api/admin/sheets/${sheetId}/rows`, 'POST', { count }), 201)) as { rowIds: string[]; grid: any };
}
const setCell = (rowId: string, columnId: string, body: Record<string, unknown>) => admin(`/api/admin/rows/${rowId}/cells/${columnId}`, 'PUT', body);
const grid = async (sheetId: string, qs = '') => (await ok(admin(`/api/admin/sheets/${sheetId}${qs}`))) as any;

describe('authorization', () => {
  const some = '00000000-0000-4000-8000-000000000001';
  const endpoints: [string, string, unknown?][] = [
    ['GET', '/api/admin/master-workbooks'],
    ['POST', '/api/admin/master-workbooks', { name: 'Nope', categoryId: some }],
    ['GET', `/api/admin/master-workbooks/${some}`],
    ['PATCH', `/api/admin/master-workbooks/${some}`, { name: 'Nope' }],
    ['POST', `/api/admin/master-workbooks/${some}/sheets`, { name: 'Nope' }],
    ['POST', `/api/admin/master-workbooks/${some}/sheets/reorder`, { ids: [some] }],
    ['GET', `/api/admin/sheets/${some}`],
    ['PATCH', `/api/admin/sheets/${some}`, { name: 'Nope' }],
    ['POST', `/api/admin/sheets/${some}/columns`, { header: 'X' }],
    ['POST', `/api/admin/sheets/${some}/columns/reorder`, { ids: [some] }],
    ['POST', `/api/admin/sheets/${some}/rows`, { count: 1 }],
    ['POST', `/api/admin/sheets/${some}/rows/reorder`, { ids: [some] }],
    ['PATCH', `/api/admin/columns/${some}`, { header: 'X' }],
    ['PATCH', `/api/admin/rows/${some}`, { archived: true }],
    ['PUT', `/api/admin/rows/${some}/cells/${some}`, { value: 'x' }],
  ];
  it('rejects anonymous callers with 401 on every master-workbook endpoint', async () => {
    for (const [method, path, body] of endpoints) {
      const res = await call(path, { method, ...(body === undefined ? {} : { body }) });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });
  it('rejects vendor users and vendor admins with 403 on every endpoint (reads and writes)', async () => {
    for (const cookie of [vendorCookie, vendorAdminCookie]) {
      for (const [method, path, body] of endpoints) {
        const res = await call(path, { method, ...(body === undefined ? {} : { body }), cookie });
        expect(res.status, `${method} ${path}`).toBe(403);
      }
    }
  });
  it('malformed ids are plain 404s', async () => {
    expect((await admin('/api/admin/sheets/not-a-uuid')).status).toBe(404);
    expect((await admin('/api/admin/master-workbooks/123')).status).toBe(404);
  });
});

describe('workbooks', () => {
  it('creates a workbook with name, description and category and a first worksheet', async () => {
    const { workbook, sheet } = await newWorkbook('PLC Master Template', { description: 'Controllers' });
    expect(workbook).toMatchObject({ name: 'PLC Master Template', description: 'Controllers', status: 'DRAFT', currentVersion: 0, categoryCode: 'PLC', sheetCount: 1 });
    expect(workbook.code).toBe('PLC_MASTER_TEMPLATE'); // category code is not repeated
    expect(sheet).toMatchObject({ name: 'Sheet 1', position: 0, archived: false, columnCount: 0, rowCount: 0 });
    expect(Date.parse(workbook.createdAt)).not.toBeNaN();
    expect(Date.parse(workbook.updatedAt)).not.toBeNaN();
  });
  it('generates unique codes for equal names', async () => {
    const a = await newWorkbook('Same Name');
    const b = await newWorkbook('Same Name');
    expect(a.workbook.code).not.toBe(b.workbook.code);
    expect(b.workbook.code).toBe(`${a.workbook.code}_2`);
  });
  it('validates input and the category', async () => {
    expect((await admin('/api/admin/master-workbooks', 'POST', { name: 'x', categoryId })).status).toBe(422);
    expect((await admin('/api/admin/master-workbooks', 'POST', { name: 'Valid name', categoryId: 'nope' })).status).toBe(422);
    expect((await admin('/api/admin/master-workbooks', 'POST', { name: 'Valid name', categoryId: '00000000-0000-4000-8000-000000000009' })).status).toBe(422);
    const cat = (await ok(admin('/api/admin/categories', 'POST', { code: 'OLDCAT', name: 'Old' }), 201)).category;
    await ok(admin(`/api/admin/categories/${cat.id}`, 'PATCH', { status: 'ARCHIVED' }));
    expect((await admin('/api/admin/master-workbooks', 'POST', { name: 'Valid name', categoryId: cat.id })).status).toBe(409);
  });
  it('lists, searches and filters; archived workbooks are hidden unless asked for', async () => {
    const cctv = (await ok(admin('/api/admin/categories', 'POST', { code: 'CCTV', name: 'CCTV' }), 201)).category.id;
    const w = (await ok(admin('/api/admin/master-workbooks', 'POST', { name: 'Camera Spec Zebra', categoryId: cctv }), 201)).workbook;
    const names = async (qs: string) => ((await ok(admin(`/api/admin/master-workbooks${qs}`))).workbooks as any[]).map((x) => x.name);
    expect(await names('?q=zebra')).toEqual(['Camera Spec Zebra']);
    expect(await names('?q=100%')).toEqual([]); // LIKE wildcards are literal
    expect(await names(`?categoryId=${cctv}`)).toEqual(['Camera Spec Zebra']);
    await ok(admin(`/api/admin/master-workbooks/${w.id}`, 'PATCH', { archived: true }));
    expect(await names('?q=zebra')).toEqual([]);
    expect(await names('?q=zebra&status=ARCHIVED')).toEqual(['Camera Spec Zebra']);
    expect(await names('?q=zebra&status=ALL')).toEqual(['Camera Spec Zebra']);
    expect((await admin('/api/admin/master-workbooks?status=BOGUS')).status).toBe(422);
  });
  it('renames and re-categorises without changing the id; archive and restore keep everything', async () => {
    const { workbook, sheet } = await newWorkbook('Rename Me');
    const renamed = await ok(admin(`/api/admin/master-workbooks/${workbook.id}`, 'PATCH', { name: 'Renamed', description: null }));
    expect(renamed.workbook).toMatchObject({ id: workbook.id, name: 'Renamed', description: null, code: workbook.code });
    expect(renamed.sheets[0].id).toBe(sheet.id);

    const archived = await ok(admin(`/api/admin/master-workbooks/${workbook.id}`, 'PATCH', { archived: true }));
    expect(archived.workbook.status).toBe('ARCHIVED');
    expect(archived.workbook.archivedAt).not.toBeNull();
    // An archived workbook is read-only until restored.
    expect((await admin(`/api/admin/master-workbooks/${workbook.id}`, 'PATCH', { name: 'Edit while archived' })).status).toBe(409);
    expect((await admin(`/api/admin/master-workbooks/${workbook.id}/sheets`, 'POST', { name: 'Late' })).status).toBe(409);
    expect((await admin(`/api/admin/sheets/${sheet.id}/columns`, 'POST', { header: 'Late' })).status).toBe(409);
    const restored = await ok(admin(`/api/admin/master-workbooks/${workbook.id}`, 'PATCH', { archived: false }));
    expect(restored.workbook).toMatchObject({ status: 'DRAFT', archivedAt: null, id: workbook.id });
    // The row still exists in the database: nothing was deleted.
    const [row] = await db.select().from(s.masterWorkbooks).where(eq(s.masterWorkbooks.id, workbook.id));
    expect(row).toBeDefined();
  });
  it('404 for unknown workbooks and requires at least one field to change', async () => {
    expect((await admin('/api/admin/master-workbooks/00000000-0000-4000-8000-000000000009')).status).toBe(404);
    const { workbook } = await newWorkbook('Empty Patch');
    expect((await admin(`/api/admin/master-workbooks/${workbook.id}`, 'PATCH', {})).status).toBe(422);
  });
});

describe('worksheets', () => {
  it('adds, renames and reorders worksheets; ids never change', async () => {
    const { workbook, sheet: first } = await newWorkbook('Sheets WB');
    const second = (await ok(admin(`/api/admin/master-workbooks/${workbook.id}/sheets`, 'POST', { name: 'Specs' }), 201)).sheetId as string;
    const third = (await ok(admin(`/api/admin/master-workbooks/${workbook.id}/sheets`, 'POST', { name: 'Prices' }), 201)).sheetId as string;
    const before = (await ok(admin(`/api/admin/master-workbooks/${workbook.id}`))).sheets as any[];
    expect(before.map((x) => x.name)).toEqual(['Sheet 1', 'Specs', 'Prices']);

    await ok(admin(`/api/admin/sheets/${second}`, 'PATCH', { name: 'Technical Specs' }));
    const reordered = await ok(admin(`/api/admin/master-workbooks/${workbook.id}/sheets/reorder`, 'POST', { ids: [third, first.id, second] }));
    expect(reordered.sheets.map((x: any) => x.id)).toEqual([third, first.id, second]);
    expect(reordered.sheets.map((x: any) => x.position)).toEqual([0, 1, 2]);
    expect(new Set(reordered.sheets.map((x: any) => x.id))).toEqual(new Set(before.map((x) => x.id)));
    expect(reordered.sheets.find((x: any) => x.id === second).name).toBe('Technical Specs');
  });
  it('rejects duplicate names (case-insensitive), empty names and stale reorder lists', async () => {
    const { workbook, sheet } = await newWorkbook('Dup WB');
    expect((await admin(`/api/admin/master-workbooks/${workbook.id}/sheets`, 'POST', { name: 'SHEET 1' })).status).toBe(409);
    expect((await admin(`/api/admin/master-workbooks/${workbook.id}/sheets`, 'POST', { name: '  ' })).status).toBe(422);
    expect((await admin(`/api/admin/master-workbooks/${workbook.id}/sheets/reorder`, 'POST', { ids: [] })).status).toBe(422);
    expect((await admin(`/api/admin/master-workbooks/${workbook.id}/sheets/reorder`, 'POST', { ids: [sheet.id, sheet.id] })).status).toBe(409);
    expect((await admin(`/api/admin/master-workbooks/${workbook.id}/sheets/reorder`, 'POST', { ids: ['00000000-0000-4000-8000-000000000009'] })).status).toBe(409);
  });
  it('archives and restores a worksheet, keeping its data; its name can be reused while archived', async () => {
    const { workbook, sheet } = await newWorkbook('Archive Sheet WB');
    const col = await newColumn(sheet.id, { header: 'Item' });
    const { rowIds } = await addRows(sheet.id);
    expect((await setCell(rowIds[0]!, col.id, { value: 'kept' })).status).toBe(200);

    const archived = await ok(admin(`/api/admin/sheets/${sheet.id}`, 'PATCH', { archived: true }));
    expect(archived.sheets[0]).toMatchObject({ id: sheet.id, archived: true });
    expect((await admin(`/api/admin/sheets/${sheet.id}/columns`, 'POST', { header: 'Nope' })).status).toBe(409);
    await ok(admin(`/api/admin/master-workbooks/${workbook.id}/sheets`, 'POST', { name: 'Sheet 1' }), 201); // name free again
    expect((await admin(`/api/admin/sheets/${sheet.id}`, 'PATCH', { archived: false })).status).toBe(409); // now clashes
    // Restoring with a free name works in one step.
    const back = await ok(admin(`/api/admin/sheets/${sheet.id}`, 'PATCH', { name: 'Old Sheet', archived: false }));
    expect(back.sheets.find((x: any) => x.id === sheet.id)).toMatchObject({ name: 'Old Sheet', archived: false });
  });
});

describe('columns', () => {
  it('creates every supported column type with its configuration', async () => {
    const { sheet } = await newWorkbook('Types WB');
    const text = await newColumn(sheet.id, { header: 'Make', dataType: 'TEXT', isRequired: true });
    const num = await newColumn(sheet.id, { header: 'Qty', dataType: 'NUMBER', defaultValue: 1 });
    const cur = await newColumn(sheet.id, { header: 'Price', dataType: 'CURRENCY' });
    const date = await newColumn(sheet.id, { header: 'Delivery', dataType: 'DATE' });
    const bool = await newColumn(sheet.id, { header: 'Certified', dataType: 'BOOLEAN', defaultValue: false });
    const sel = await newColumn(sheet.id, { header: 'Region', dataType: 'SELECT', choices: ['North', 'South'], owner: 'VENDOR' });
    const long = await newColumn(sheet.id, { header: 'Remarks', dataType: 'LONG_TEXT', owner: 'VENDOR', width: 400 });
    expect(text).toMatchObject({ dataType: 'TEXT', isRequired: true, owner: 'MASTER', position: 0, archived: false });
    expect(num).toMatchObject({ dataType: 'NUMBER', defaultValue: 1 });
    expect(cur).toMatchObject({ dataType: 'CURRENCY', currency: 'INR' });
    expect(date.dataType).toBe('DATE');
    expect(bool).toMatchObject({ dataType: 'BOOLEAN', defaultValue: false });
    expect(sel).toMatchObject({ dataType: 'SELECT', choices: ['North', 'South'], owner: 'VENDOR' });
    expect(long).toMatchObject({ dataType: 'LONG_TEXT', owner: 'VENDOR', width: 400 });
    expect([text, num, cur, date, bool, sel, long].map((c) => c.position)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const g = await grid(sheet.id);
    expect(g.columns).toHaveLength(7);
    expect(g.sheet.columnCount).toBe(7);
  });
  it('validates configuration', async () => {
    const { sheet } = await newWorkbook('Col Validation WB');
    const post = (body: unknown) => admin(`/api/admin/sheets/${sheet.id}/columns`, 'POST', body);
    expect((await post({ header: '' })).status).toBe(422);
    expect((await post({ header: 'X', dataType: 'FORMULA' })).status).toBe(422);
    expect((await post({ header: 'X', dataType: 'SELECT' })).status).toBe(422); // needs options
    expect((await post({ header: 'X', dataType: 'SELECT', choices: ['A', 'a'] })).status).toBe(422); // duplicates
    expect((await post({ header: 'X', dataType: 'NUMBER', defaultValue: 'abc' })).status).toBe(422);
    expect((await post({ header: 'X', dataType: 'DATE', defaultValue: '2025-02-30' })).status).toBe(422);
    expect((await post({ header: 'X', dataType: 'SELECT', choices: ['A'], defaultValue: 'B' })).status).toBe(422);
    expect((await post({ header: 'X', dataType: 'CURRENCY', currency: 'rupees' })).status).toBe(422);
    expect((await post({ header: 'X', width: 5 })).status).toBe(422);
    expect((await post({ header: 'Fine' })).status).toBe(201);
  });
  it('renames, retypes, reorders and archives columns without changing ids', async () => {
    const { sheet } = await newWorkbook('Column Ops WB');
    const a = await newColumn(sheet.id, { header: 'A' });
    const b = await newColumn(sheet.id, { header: 'B' });
    const c = await newColumn(sheet.id, { header: 'C' });
    const renamed = (await ok(admin(`/api/admin/columns/${a.id}`, 'PATCH', { header: 'Alpha', isRequired: true, owner: 'VENDOR' }))).column;
    expect(renamed).toMatchObject({ id: a.id, header: 'Alpha', isRequired: true, owner: 'VENDOR' });

    const re = await ok(admin(`/api/admin/sheets/${sheet.id}/columns/reorder`, 'POST', { ids: [c.id, a.id, b.id] }));
    expect(re.columns.map((x: any) => x.id)).toEqual([c.id, a.id, b.id]);
    expect(re.columns.map((x: any) => x.position)).toEqual([0, 1, 2]);
    expect((await admin(`/api/admin/sheets/${sheet.id}/columns/reorder`, 'POST', { ids: [c.id, a.id] })).status).toBe(409);

    await ok(admin(`/api/admin/columns/${b.id}`, 'PATCH', { archived: true }));
    expect((await grid(sheet.id)).columns.map((x: any) => x.id)).toEqual([c.id, a.id]);
    expect((await grid(sheet.id, '?includeArchived=true')).columns.map((x: any) => x.id)).toContain(b.id);
    expect((await admin(`/api/admin/columns/${b.id}`, 'PATCH', { header: 'Edit archived' })).status).toBe(409);
    const restored = (await ok(admin(`/api/admin/columns/${b.id}`, 'PATCH', { archived: false }))).column;
    expect(restored).toMatchObject({ id: b.id, archived: false });
    expect(restored.position).toBeGreaterThan(2);
  });
  it('blocks a type or option change that would invalidate stored values, and normalises compatible ones', async () => {
    const { sheet } = await newWorkbook('Retype WB');
    const col = await newColumn(sheet.id, { header: 'Mixed', dataType: 'TEXT' });
    const { rowIds } = await addRows(sheet.id, 2);
    await ok(setCell(rowIds[0]!, col.id, { value: '12' }));
    await ok(setCell(rowIds[1]!, col.id, { value: 'abc' }));
    const blocked = await admin(`/api/admin/columns/${col.id}`, 'PATCH', { dataType: 'NUMBER' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details).toEqual({ invalidValues: 1 });
    await ok(setCell(rowIds[1]!, col.id, { value: null }));
    await ok(admin(`/api/admin/columns/${col.id}`, 'PATCH', { dataType: 'NUMBER' }));
    const g = await grid(sheet.id);
    expect(g.rows.find((r: any) => r.id === rowIds[0]).cells[col.id]).toMatchObject({ value: 12, version: 2 });

    const sel = await newColumn(sheet.id, { header: 'Status', dataType: 'SELECT', choices: ['Open', 'Closed'] });
    await ok(setCell(rowIds[0]!, sel.id, { value: 'Closed' }));
    expect((await admin(`/api/admin/columns/${sel.id}`, 'PATCH', { choices: ['Open'] })).status).toBe(409);
    await ok(admin(`/api/admin/columns/${sel.id}`, 'PATCH', { choices: ['Open', 'Closed', 'Hold'] }));
  });
});

describe('rows and cells', () => {
  it('adds rows, applies defaults, edits cells and keeps row and column ids', async () => {
    const { sheet } = await newWorkbook('Cells WB');
    const make = await newColumn(sheet.id, { header: 'Make' });
    const qty = await newColumn(sheet.id, { header: 'Qty', dataType: 'NUMBER', defaultValue: 5 });
    const { rowIds, grid: g1 } = await addRows(sheet.id, 3);
    expect(g1.rows.map((r: any) => r.id)).toEqual(rowIds);
    expect(g1.rows[0].cells[qty.id]).toMatchObject({ value: 5, version: 1 });
    expect(g1.rows[0].cells[make.id]).toBeUndefined();

    const saved = (await ok(setCell(rowIds[0]!, make.id, { value: 'Siemens' }))).cell;
    expect(saved).toEqual({ value: 'Siemens', version: 1, changed: true });
    const again = (await ok(setCell(rowIds[0]!, make.id, { value: 'Siemens' }))).cell;
    expect(again).toEqual({ value: 'Siemens', version: 1, changed: false }); // unchanged: no new version
    const edited = (await ok(setCell(rowIds[0]!, make.id, { value: 'ABB' }))).cell;
    expect(edited).toMatchObject({ value: 'ABB', version: 2 });

    const g2 = await grid(sheet.id);
    expect(g2.rows.map((r: any) => r.id)).toEqual(rowIds);
    expect(g2.columns.map((c: any) => c.id)).toEqual([make.id, qty.id]);
    expect(g2.rows[0].cells[make.id]).toEqual({ value: 'ABB', version: 2 });

    // Every change is in the append-only history (default fills + the two real edits).
    const hist = await db.select().from(s.cellChangeHistory).where(eq(s.cellChangeHistory.rowId, rowIds[0]!));
    expect(hist.map((h) => [h.newValue, h.cellVersion].join(':')).sort()).toEqual(['5:1', 'ABB:2', 'Siemens:1']);
    expect(hist.every((h) => h.scope === 'MASTER' && h.source === 'UI')).toBe(true);
  });
  it('validates values against the column type', async () => {
    const { sheet } = await newWorkbook('Validation WB');
    const num = await newColumn(sheet.id, { header: 'N', dataType: 'NUMBER' });
    const cur = await newColumn(sheet.id, { header: 'C', dataType: 'CURRENCY' });
    const date = await newColumn(sheet.id, { header: 'D', dataType: 'DATE' });
    const bool = await newColumn(sheet.id, { header: 'B', dataType: 'BOOLEAN' });
    const sel = await newColumn(sheet.id, { header: 'S', dataType: 'SELECT', choices: ['Yes', 'No'] });
    const text = await newColumn(sheet.id, { header: 'T', dataType: 'TEXT' });
    const { rowIds } = await addRows(sheet.id);
    const r = rowIds[0]!;
    const cases: [string, unknown, number][] = [
      [num.id, 'abc', 422],
      [num.id, 1e20, 422],
      [num.id, '1,250.5', 200],
      [cur.id, '99.99', 200],
      [cur.id, true, 422],
      [date.id, '2025-13-01', 422],
      [date.id, '2025-12-31', 200],
      [bool.id, 'maybe', 422],
      [bool.id, true, 200],
      [sel.id, 'Maybe', 422],
      [sel.id, 'Yes', 200],
      [text.id, 'x'.repeat(1001), 422],
      [text.id, 'ok', 200],
    ];
    for (const [col, value, status] of cases) expect((await setCell(r, col, { value })).status, `${String(value).slice(0, 20)}`).toBe(status);
    const g = await grid(sheet.id);
    expect(g.rows[0].cells[num.id].value).toBe(1250.5);
    expect(g.rows[0].cells[cur.id].value).toBe(99.99);
    // Empty clears the cell.
    expect((await ok(setCell(r, num.id, { value: '' }))).cell.value).toBeNull();
  });
  it('uses optimistic concurrency and refuses columns from another sheet', async () => {
    const { sheet } = await newWorkbook('Concurrency WB');
    const other = await newWorkbook('Other WB');
    const col = await newColumn(sheet.id, { header: 'Note' });
    const foreign = await newColumn(other.sheet.id, { header: 'Foreign' });
    const { rowIds } = await addRows(sheet.id);
    await ok(setCell(rowIds[0]!, col.id, { value: 'v1', expectedVersion: 0 }));
    const stale = await setCell(rowIds[0]!, col.id, { value: 'v2', expectedVersion: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.details).toMatchObject({ currentVersion: 1, currentValue: 'v1' });
    await ok(setCell(rowIds[0]!, col.id, { value: 'v2', expectedVersion: 1 }));
    expect((await setCell(rowIds[0]!, foreign.id, { value: 'x' })).status).toBe(404);
    expect((await setCell('00000000-0000-4000-8000-000000000009', col.id, { value: 'x' })).status).toBe(404);
    expect((await setCell(rowIds[0]!, col.id, { value: { nested: true } })).status).toBe(422);
  });
  it('reorders and archives rows; archived rows keep their cells and history', async () => {
    const { sheet } = await newWorkbook('Rows WB');
    const col = await newColumn(sheet.id, { header: 'Item' });
    const { rowIds } = await addRows(sheet.id, 3);
    await ok(setCell(rowIds[1]!, col.id, { value: 'second' }));
    const reordered = await ok(admin(`/api/admin/sheets/${sheet.id}/rows/reorder`, 'POST', { ids: [rowIds[2]!, rowIds[0]!, rowIds[1]!] }));
    expect(reordered.rows.map((r: any) => r.id)).toEqual([rowIds[2], rowIds[0], rowIds[1]]);
    expect(reordered.rows.find((r: any) => r.id === rowIds[1]).cells[col.id].value).toBe('second');
    expect((await admin(`/api/admin/sheets/${sheet.id}/rows/reorder`, 'POST', { ids: [rowIds[0]!] })).status).toBe(409);

    const archived = await ok(admin(`/api/admin/rows/${rowIds[1]}`, 'PATCH', { archived: true }));
    expect(archived.rows.map((r: any) => r.id)).not.toContain(rowIds[1]);
    expect(archived.sheet.rowCount).toBe(2);
    expect((await setCell(rowIds[1]!, col.id, { value: 'late' })).status).toBe(409);
    const withArchived = await grid(sheet.id, '?includeArchived=true');
    expect(withArchived.rows.find((r: any) => r.id === rowIds[1])).toMatchObject({ archived: true, cells: { [col.id]: { value: 'second' } } });
    const hist = await db.select().from(s.cellChangeHistory).where(eq(s.cellChangeHistory.rowId, rowIds[1]!));
    expect(hist).toHaveLength(1);
    const restored = await ok(admin(`/api/admin/rows/${rowIds[1]}`, 'PATCH', { archived: false }));
    expect(restored.rows.map((r: any) => r.id)).toContain(rowIds[1]);
  });
  it('rejects bad row counts', async () => {
    const { sheet } = await newWorkbook('Row Count WB');
    expect((await admin(`/api/admin/sheets/${sheet.id}/rows`, 'POST', { count: 0 })).status).toBe(422);
    expect((await admin(`/api/admin/sheets/${sheet.id}/rows`, 'POST', { count: 101 })).status).toBe(422);
  });
});

describe('stable identifiers and audit', () => {
  it('keeps every id identical across rename, retype, reorder and cell edits', async () => {
    const { workbook, sheet } = await newWorkbook('Stable IDs WB');
    const a = await newColumn(sheet.id, { header: 'A' });
    const b = await newColumn(sheet.id, { header: 'B', dataType: 'NUMBER' });
    const { rowIds } = await addRows(sheet.id, 3);
    const snapshot = async () => {
      const g = await grid(sheet.id, '?includeArchived=true');
      return { sheets: [g.sheet.id], columns: g.columns.map((c: any) => c.id).sort(), rows: g.rows.map((r: any) => r.id).sort() };
    };
    const before = await snapshot();

    await ok(admin(`/api/admin/master-workbooks/${workbook.id}`, 'PATCH', { name: 'Stable IDs Renamed' }));
    await ok(admin(`/api/admin/sheets/${sheet.id}`, 'PATCH', { name: 'Renamed Sheet' }));
    await ok(admin(`/api/admin/columns/${a.id}`, 'PATCH', { header: 'A2', dataType: 'LONG_TEXT' }));
    await ok(admin(`/api/admin/sheets/${sheet.id}/columns/reorder`, 'POST', { ids: [b.id, a.id] }));
    await ok(admin(`/api/admin/sheets/${sheet.id}/rows/reorder`, 'POST', { ids: [...rowIds].reverse() }));
    await ok(setCell(rowIds[0]!, b.id, { value: 7 }));
    await ok(setCell(rowIds[0]!, b.id, { value: 8 }));

    expect(await snapshot()).toEqual(before);
    const [wb] = await db.select().from(s.masterWorkbooks).where(eq(s.masterWorkbooks.id, workbook.id));
    expect(wb!.name).toBe('Stable IDs Renamed');
  });
  it('assigns the working version to new structure and records it on archive (data model for future sync)', async () => {
    const { workbook, sheet } = await newWorkbook('Version WB');
    const col = await newColumn(sheet.id, { header: 'V' });
    const { rowIds } = await addRows(sheet.id);
    await ok(admin(`/api/admin/columns/${col.id}`, 'PATCH', { archived: true }));
    await ok(admin(`/api/admin/rows/${rowIds[0]}`, 'PATCH', { archived: true }));
    const [c] = await db.select().from(s.masterColumns).where(eq(s.masterColumns.id, col.id));
    const [r] = await db.select().from(s.masterRows).where(eq(s.masterRows.id, rowIds[0]!));
    const [sh] = await db.select().from(s.masterSheets).where(eq(s.masterSheets.id, sheet.id));
    expect([c!.introducedVersion, c!.archivedVersion, r!.introducedVersion, r!.archivedVersion, sh!.introducedVersion]).toEqual([1, 1, 1, 1, 1]);
    const [wb] = await db.select().from(s.masterWorkbooks).where(eq(s.masterWorkbooks.id, workbook.id));
    expect(wb!.currentVersion).toBe(0); // nothing is published in this phase
  });
  it('writes audit records for important operations, including the actor, and no cell content', async () => {
    const { workbook, sheet } = await newWorkbook('Audit WB');
    const col = await newColumn(sheet.id, { header: 'Secret header' });
    const { rowIds } = await addRows(sheet.id);
    await ok(setCell(rowIds[0]!, col.id, { value: 'SENSITIVE-CELL-CONTENT' }));
    await ok(admin(`/api/admin/master-workbooks/${workbook.id}`, 'PATCH', { archived: true }));
    const logs = await db.select().from(s.activityLogs).where(eq(s.activityLogs.masterWorkbookId, workbook.id));
    const actions = logs.map((l) => l.action);
    expect(actions).toEqual(expect.arrayContaining(['master_workbook.created', 'master_column.created', 'master_row.created', 'master_workbook.archived']));
    expect(logs.every((l) => l.actorUserId && l.actorRole === 'ADMIN')).toBe(true);
    expect(JSON.stringify(logs)).not.toContain('SENSITIVE-CELL-CONTENT');
  });
  it('updates the workbook last-modified time on edits', async () => {
    const { workbook, sheet } = await newWorkbook('Modified WB');
    const before = Date.parse(workbook.updatedAt);
    await new Promise((r) => setTimeout(r, 15));
    await newColumn(sheet.id, { header: 'Touch' });
    const after = Date.parse((await ok(admin(`/api/admin/master-workbooks/${workbook.id}`))).workbook.updatedAt);
    expect(after).toBeGreaterThan(before);
  });
});

describe('transactions', () => {
  it('rolls back a whole operation when any step fails (nothing half-written)', async () => {
    const { workbook, sheet } = await newWorkbook('Atomic WB');
    // A SELECT column with no valid default fails after the validation of earlier fields: nothing must persist.
    const before = (await grid(sheet.id)).columns.length;
    expect((await admin(`/api/admin/sheets/${sheet.id}/columns`, 'POST', { header: 'Bad', dataType: 'SELECT', choices: ['A'], defaultValue: 'Z' })).status).toBe(422);
    expect((await grid(sheet.id)).columns).toHaveLength(before);
    // A failing reorder (stale list) leaves positions untouched.
    const second = (await ok(admin(`/api/admin/master-workbooks/${workbook.id}/sheets`, 'POST', { name: 'Second' }), 201)).sheetId as string;
    expect((await admin(`/api/admin/master-workbooks/${workbook.id}/sheets/reorder`, 'POST', { ids: [second] })).status).toBe(409);
    const sheets = (await ok(admin(`/api/admin/master-workbooks/${workbook.id}`))).sheets as any[];
    expect(sheets.map((x) => x.id)).toEqual([sheet.id, second]);
  });
});

describe('Preview shared-database safeguards', () => {
  it('Preview creates TEST_ workbooks and refuses to change non-test ones', async () => {
    const real = (await newWorkbook('Real Business Workbook')).workbook;
    vi.stubEnv('VERCEL_ENV', 'preview');
    const created = (await ok(admin('/api/admin/master-workbooks', 'POST', { name: 'Preview Try', categoryId }), 201)).workbook;
    expect(created.code.startsWith('TEST_')).toBe(true);
    // Test workbooks can be edited in Preview...
    expect((await admin(`/api/admin/master-workbooks/${created.id}`, 'PATCH', { name: 'Preview Try 2' })).status).toBe(200);
    // ...but real ones cannot be touched, at any level.
    const sheetId = (await ok(admin(`/api/admin/master-workbooks/${real.id}`))).sheets[0].id as string;
    const blocked = await admin(`/api/admin/master-workbooks/${real.id}`, 'PATCH', { name: 'Hacked' });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('test_records_only');
    expect((await admin(`/api/admin/master-workbooks/${real.id}/sheets`, 'POST', { name: 'X' })).status).toBe(403);
    expect((await admin(`/api/admin/sheets/${sheetId}/columns`, 'POST', { header: 'X' })).status).toBe(403);
    expect((await admin(`/api/admin/sheets/${sheetId}/rows`, 'POST', { count: 1 })).status).toBe(403);
    // Reading stays allowed.
    expect((await admin(`/api/admin/sheets/${sheetId}`)).status).toBe(200);
    vi.unstubAllEnvs();
    expect((await admin(`/api/admin/master-workbooks/${real.id}`, 'PATCH', { name: 'Real Business Workbook v2' })).status).toBe(200);
  });
  it('the opt-out variable lifts the Preview restriction', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('PREVIEW_ALLOW_NON_TEST_RECORDS', 'true');
    const wb = (await ok(admin('/api/admin/master-workbooks', 'POST', { name: 'Allowed Real', categoryId }), 201)).workbook;
    expect(wb.code.startsWith('TEST_')).toBe(false);
  });
});
