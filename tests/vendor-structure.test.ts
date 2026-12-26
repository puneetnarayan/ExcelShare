import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import { resolveRoute } from '../server/routes/index.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics, userIdsOf } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let adminCookie: string;
let abbCookie: string;
let sieCookie: string;
let abbId: string;
let sieId: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  const method = init.method ?? 'GET';
  const headers = new Headers({ host: 'bhq.example.test', 'x-forwarded-proto': 'https' });
  if (init.cookie) headers.set('cookie', init.cookie);
  if (method !== 'GET') headers.set('origin', ORIGIN);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  const u = new URL(ORIGIN + path);
  const hit = resolveRoute(u.pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  return hit.route.handle(new Request(ORIGIN + path, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }), openDb, hit.params);
}
async function login(email: string, password: string) {
  const res = await call('/api/auth/login', { method: 'POST', body: { email, password } });
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}
const as = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await call(path, { method, cookie, ...(body === undefined ? {} : { body }) });
  return { status: res.status, body: (await res.json()) as any };
};
const admin = (path: string, method = 'GET', body?: unknown) => as(adminCookie, path, method, body);
const ok = async (p: Promise<{ status: number; body: any }>, status = 200) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};
const col = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), header: 'Col', dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, width: 120, choices: [] as string[], defaultValue: null, currency: null, validation: null, ...over });
const row = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), height: null, vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false, ...over });


let m: { id: string; sheetId: string };
let abbWb: string;
let sieWb: string;
let otherSheet: string;
const cols = [col({ header: 'Item' }), col({ header: 'Price', owner: 'VENDOR' }), col({ header: 'Qty', owner: 'VENDOR' }), col({ header: 'Total' })];
const rows = Array.from({ length: 5 }, () => row());
const base = (wb: string) => `/api/admin/vendor-workbooks/${wb}/sheets/${m.sheetId}`;
const doc = async (wb: string, sheet = m.sheetId) => (await ok(admin(`/api/admin/vendor-workbooks/${wb}/sheets/${sheet}/document`))).document;
const at = (d: any, r: number, c: number) => d.cells.find((x: any) => x.r === r && x.c === c);

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  const basics = await seedBasics(db);
  abbId = basics.abb.id;
  sieId = basics.siemens.id;
  adminCookie = await login('admin@example.test', ADMIN_PASSWORD);
  abbCookie = await login('user@abb.example.test', VENDOR_PASSWORD);
  sieCookie = await login('user@siemens.example.test', VENDOR_PASSWORD);
  const cat = (await ok(admin('/api/admin/categories', 'POST', { code: 'BHQ_STR', name: 'Structure' }), 201)).category.id;
  const b = await ok(admin('/api/admin/master-workbooks', 'POST', { name: 'Structure master', categoryId: cat }), 201);
  m = { id: b.workbook.id, sheetId: b.sheets[0].id };
  // Row 1 and column A are frozen. D2:D4 = price x qty, D5 = their sum.
  await ok(
    admin(`/api/admin/sheets/${m.sheetId}/document`, 'PUT', {
      baseRevision: 0,
      columns: cols,
      rows,
      cells: [
        ...['Item', 'Price', 'Qty', 'Total'].map((v, c) => ({ r: 0, c, v, s: 'head' })),
        ...[1, 2, 3].flatMap((r) => [{ r, c: 0, v: `Item ${r}` }, { r, c: 1, v: 10 * r, s: 'body' }, { r, c: 2, v: 2 }, { r, c: 3, v: 20 * r, f: `=B${r + 1}*C${r + 1}` }]),
        { r: 4, c: 3, v: 120, f: '=SUM(D2:D4)' },
      ],
      styles: { head: { bl: 1 }, body: { it: 1 } },
      config: { merges: [], freezeRows: 1, freezeColumns: 1 },
    }),
  );
  otherSheet = (await ok(admin(`/api/admin/master-workbooks/${m.id}/sheets`, 'POST', { name: 'Summary' }), 201)).sheet?.id;
  const name = b.sheets[0].name as string;
  if (!otherSheet) otherSheet = (await ok(admin(`/api/admin/master-workbooks/${m.id}`))).sheets.find((x: any) => x.name === 'Summary').id;
  await ok(admin(`/api/admin/sheets/${otherSheet}/document`, 'PUT', { baseRevision: 0, columns: [col()], rows: [row()], cells: [{ r: 0, c: 0, v: 120, f: `='${name}'!D5` }], styles: {}, config: { merges: [], freezeRows: 0, freezeColumns: 0 } }));
  await ok(admin(`/api/admin/master-workbooks/${m.id}/assignments`, 'POST', { vendorIds: [abbId, sieId], userIds: await userIdsOf(db, [abbId, sieId]) }));
  const id = async (cookie: string) => (await as(cookie, '/api/vendor/workbooks')).body.workbooks.find((w: any) => w.code.startsWith('BHQ_STR')).id as string;
  abbWb = await id(abbCookie);
  sieWb = await id(sieCookie);
});
afterAll(() => t.close());

describe('rows and columns of one vendor workbook', () => {
  it('adds a row in that workbook only: positions, formulas and look follow, the master and the other vendor stay as they were', async () => {
    const masterBefore = (await ok(admin(`/api/admin/sheets/${m.sheetId}/document`))).document;
    const otherBefore = await doc(sieWb);
    const made = (await ok(admin(`${base(abbWb)}/add`, 'POST', { kind: 'row', afterId: rows[1]!.id, count: 2 }), 201)).result.ids as string[];
    const d = await doc(abbWb);
    const ordinary = d.rows.map((r: any) => r.id);
    expect(ordinary).toEqual([rows[0]!.id, rows[1]!.id, ...made, rows[2]!.id, rows[3]!.id, rows[4]!.id]);
    expect(at(d, 4, 3).f).toBe('=B5*C5');
    expect(at(d, 6, 3).f).toBe('=SUM(D2:D6)');
    expect(at(d, 2, 1)).toMatchObject({ v: null, s: at(d, 1, 1).s }); // looks like the row above
    expect(at(await doc(abbWb, otherSheet), 0, 0).f).toMatch(/!D7$/); // another worksheet that reads it follows too
    expect((await ok(admin(`/api/admin/sheets/${m.sheetId}/document`))).document).toEqual(masterBefore);
    expect(await doc(sieWb)).toEqual(otherBefore);
    // Both sides can write in it; another vendor cannot reach it.
    const edit = (rowId: string) => ({ edits: [{ rowId, columnId: cols[1]!.id, value: '7', expectedVersion: 0 }] });
    await ok(as(abbCookie, `/api/vendor/workbooks/${abbWb}/sheets/${m.sheetId}/responses`, 'PUT', edit(made[0]!)));
    await ok(admin(`${base(abbWb)}/responses`, 'PUT', edit(made[1]!)));
    expect((await admin(`${base(sieWb)}/responses`, 'PUT', edit(made[0]!))).status).toBe(404);
    expect((await as(sieCookie, `/api/vendor/workbooks/${sieWb}/sheets/${m.sheetId}/responses`, 'PUT', edit(made[0]!))).status).toBe(404);
    const seen = (await ok(as(abbCookie, `/api/vendor/workbooks/${abbWb}/sheets/${m.sheetId}/document`))).document;
    expect(at(seen, 2, 1).v).toBe('7');
    // Inserting again after the same row goes directly after it.
    const again = (await ok(admin(`${base(abbWb)}/add`, 'POST', { kind: 'row', afterId: rows[1]!.id, count: 1 }), 201)).result.ids[0];
    expect((await doc(abbWb)).rows[2].id).toBe(again);
    await ok(admin(`${base(abbWb)}/remove`, 'POST', { rowIds: [again] }));
    expect((await doc(abbWb)).rows.map((r: any) => r.id)).toEqual(ordinary);
  });

  it('adds and removes columns, and formulas typed in the workbook itself follow', async () => {
    await ok(admin(`${base(abbWb)}/responses`, 'PUT', { edits: [{ rowId: rows[4]!.id, columnId: cols[2]!.id, value: 6, formula: '=SUM(C2:C6)', expectedVersion: 0 }] }));
    const [c] = (await ok(admin(`${base(abbWb)}/add`, 'POST', { kind: 'column', afterId: cols[1]!.id, count: 1 }), 201)).result.ids as string[];
    let d = await doc(abbWb);
    // (the vendor's comment column, added by the app when the workbook was allotted, comes last)
    expect(d.columns.slice(0, 5).map((x: any) => x.id)).toEqual([cols[0]!.id, cols[1]!.id, c, cols[2]!.id, cols[3]!.id]);
    expect(at(d, 6, 3).f).toBe('=SUM(D2:D6)');
    expect(at(d, 1, 4).f).toBe('=B2*D2');
    await ok(admin(`${base(abbWb)}/responses`, 'PUT', { edits: [{ rowId: rows[1]!.id, columnId: c, value: 'New price', expectedVersion: 0 }] }));
    // The Comparison shows the added column for that vendor only.
    const cmp = (await ok(admin(`/api/admin/comparison/${m.id}`))).comparison;
    const line = cmp.grid[0].rows.find((r: any) => r.rowId === rows[1]!.id);
    const vi = (code: string) => cmp.vendors.findIndex((v: any) => v.vendorCode === code);
    expect(line.vendors[vi('ABB')].map((x: any) => x.v)).toContain('New price');
    expect(line.vendors[vi('SIEMENS')].map((x: any) => x.v)).not.toContain('New price');
    // Removing a column a formula needs keeps the last value; ranges shrink.
    await ok(admin(`${base(abbWb)}/remove`, 'POST', { columnIds: [cols[1]!.id, c] }));
    d = await doc(abbWb);
    expect(d.columns).toHaveLength(4);
    expect(at(d, 1, 2)).toMatchObject({ v: 20 });
    expect(at(d, 1, 2).f).toBeUndefined();
    expect(at(d, 6, 1).f).toBe('=SUM(B2:B6)');
  });

  it('refuses the frozen rows and columns, foreign ids and vendors', async () => {
    for (const [path, body] of [
      ['remove', { rowIds: [rows[0]!.id] }],
      ['remove', { columnIds: [cols[0]!.id] }],
      ['add', { kind: 'row', afterId: null, count: 1 }],
      ['add', { kind: 'column', afterId: null, count: 1 }],
    ] as const) {
      const r = await admin(`${base(sieWb)}/${path}`, 'POST', body);
      expect(r.status, path).toBe(409);
      expect(r.body.error.message).toContain('master workbook only');
    }
    await ok(admin(`${base(sieWb)}/add`, 'POST', { kind: 'row', afterId: rows[0]!.id, count: 1 }), 201); // directly below the frozen rows is fine
    expect((await admin(`${base(sieWb)}/add`, 'POST', { kind: 'row', afterId: randomUUID(), count: 1 })).status).toBe(404);
    expect((await as(abbCookie, `${base(abbWb)}/add`, 'POST', { kind: 'row', afterId: rows[1]!.id, count: 1 })).status).toBe(403);
  });
});

describe('worksheets of one vendor workbook', () => {
  it('renames and deletes in that workbook only, and formulas follow the new name', async () => {
    const list = async (wb: string) => (await ok(admin(`/api/admin/vendor-workbooks/${wb}`))).workbook.sheets.map((s: any) => s.name);
    const before = await list(sieWb);
    const url = (wb: string, s: string) => `/api/admin/vendor-workbooks/${wb}/sheets/${s}`;
    await ok(admin(url(sieWb, m.sheetId), 'PATCH', { name: 'Prices 26' }));
    expect(await list(sieWb)).toEqual(['Prices 26', before[1]]);
    expect(await list(abbWb)).toEqual(before);
    expect((await doc(sieWb)).name).toBe('Prices 26');
    expect(at(await doc(sieWb, otherSheet), 0, 0).f).toMatch(/^='Prices 26'!D\d$/);
    expect((await admin(url(sieWb, otherSheet), 'PATCH', { name: 'prices 26' })).status).toBe(409);
    await ok(admin(url(sieWb, otherSheet), 'DELETE'));
    expect(await list(sieWb)).toEqual(['Prices 26']);
    expect((await admin(url(sieWb, m.sheetId), 'DELETE')).status).toBe(409); // the last one stays
    expect(await list(abbWb)).toEqual(before);
    expect((await ok(admin(`/api/admin/comparison/${m.id}`))).comparison.grid).toHaveLength(2);
  });
});

describe('Comparison: every vendor cell can be edited', () => {
  it('offers empty cells and locked ones, and not what was removed from the workbook', async () => {
    const cmp = (await ok(admin(`/api/admin/comparison/${m.id}`))).comparison;
    const g = cmp.grid[0];
    const sie = cmp.vendors.findIndex((v: any) => v.vendorCode === 'SIEMENS');
    const abb = cmp.vendors.findIndex((v: any) => v.vendorCode === 'ABB');
    const r = g.rows.find((x: any) => x.rowId === rows[4]!.id);
    expect(r.empty[sie].map(([i]: [number]) => g.fillable[i].columnId)).toEqual([cols[1]!.id, cols[2]!.id]);
    const total = r.vendors[sie].find((x: any) => x.columnId === cols[3]!.id);
    expect(total).toMatchObject({ v: 120, editable: true }); // locked for the vendor, editable for the Admin
    await ok(admin(`${base(sieWb)}/responses`, 'PUT', { edits: [{ rowId: rows[4]!.id, columnId: cols[3]!.id, value: 'by hand', expectedVersion: total.ver }] }));
    const next = (await ok(admin(`/api/admin/comparison/${m.id}`))).comparison.grid[0].rows.find((x: any) => x.rowId === rows[4]!.id);
    expect(next.vendors[sie].find((x: any) => x.columnId === cols[3]!.id).v).toBe('by hand');
    const gone = g.rows.find((x: any) => x.rowId === rows[1]!.id).vendors[abb].find((x: any) => x.columnId === cols[1]!.id);
    expect(gone.editable).toBe(false);
  });
});
