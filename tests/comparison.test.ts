import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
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
let r1: ReturnType<typeof row>;
let r2: ReturnType<typeof row>;
let cItem: ReturnType<typeof col>;
let cPrice: ReturnType<typeof col>;
let cNote: ReturnType<typeof col>;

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

  const cat = (await ok(admin('/api/admin/categories', 'POST', { code: 'BHQ_CMP', name: 'Compare' }), 201)).category.id;
  const b = await ok(admin('/api/admin/master-workbooks', 'POST', { name: 'Compare master', categoryId: cat }), 201);
  m = { id: b.workbook.id, sheetId: b.sheets[0].id };
  cItem = col({ header: 'Item' });
  cPrice = col({ header: 'Price', owner: 'VENDOR', dataType: 'NUMBER', isRequired: true });
  cNote = col({ header: 'Remark', owner: 'VENDOR' });
  const cSecret = col({ header: 'Margin', visibleToVendors: false });
  r1 = row();
  r2 = row();
  const rLocked = row({ isLocked: true });
  await ok(
    admin(`/api/admin/sheets/${m.sheetId}/document`, 'PUT', {
      baseRevision: 0,
      columns: [cItem, cPrice, cNote, cSecret],
      rows: [r1, r2, rLocked],
      cells: [
        { r: 0, c: 0, v: 'Cable' },
        { r: 1, c: 0, v: 'Lamp' },
        { r: 2, c: 0, v: 'Locked' },
        { r: 0, c: 3, v: 'SECRET' },
      ],
      styles: {},
      config: { merges: [], freezeRows: 0, freezeColumns: 0 },
    }),
  );
  await ok(admin(`/api/admin/master-workbooks/${m.id}/assignments`, 'POST', { vendorIds: [abbId, sieId], userIds: await userIdsOf(db, [abbId, sieId]) }));
});
afterAll(() => t.close());

const wbOf = async (cookie: string) => (((await as(cookie, '/api/vendor/workbooks')).body.workbooks as any[]).find((w) => w.code.startsWith('BHQ_CMP')));
const answer = async (cookie: string, edits: { rowId: string; columnId: string; value: unknown }[]) => {
  const w = await wbOf(cookie);
  await ok(as(cookie, `/api/vendor/workbooks/${w.id}/sheets/${m.sheetId}/responses`, 'PUT', { edits: edits.map((e) => ({ ...e, expectedVersion: 0 })) }));
};

describe('Phase 7: vendor comparison', () => {
  it('compares only vendor-fillable fields, with master context, and never leaks hidden or locked data', async () => {
    const c = (await ok(admin(`/api/admin/comparison/${m.id}`))).comparison;
    expect(c.master).toMatchObject({ code: expect.stringContaining('BHQ_CMP'), categoryCode: 'BHQ_CMP' });
    expect(c.vendors.map((v: any) => v.vendorCode).sort()).toEqual(['ABB', 'SIEMENS']);
    // 2 open rows x 2 vendor columns (Price, Remark); the locked row and master/hidden columns are not comparable.
    expect(c.lines).toHaveLength(4);
    expect(c.lines[0].context).toEqual([{ header: 'Item', value: 'Cable' }]);
    expect(JSON.stringify(c)).not.toContain('SECRET');
    expect(c.vendors.every((v: any) => v.completionPct === 0 && v.status === 'NOT_STARTED')).toBe(true);
    expect(c.vendors[0].pendingRequired).toBe(2); // Price is required on both rows
  });

  it('shows each vendor its own values, flags differences / partial answers, and highlights the lowest price', async () => {
    await answer(abbCookie, [{ rowId: r1.id, columnId: cPrice.id, value: 100 }, { rowId: r2.id, columnId: cPrice.id, value: 50 }, { rowId: r1.id, columnId: cNote.id, value: 'Same' }]);
    await answer(sieCookie, [{ rowId: r1.id, columnId: cPrice.id, value: 90 }, { rowId: r2.id, columnId: cPrice.id, value: 50 }]);
    const c = (await ok(admin(`/api/admin/comparison/${m.id}`))).comparison;
    const idx = (code: string) => c.vendors.findIndex((v: any) => v.vendorCode === code);
    const line = (rowId: string, colId: string) => c.lines.find((l: any) => l.rowId === rowId && l.columnId === colId);
    const p1 = line(r1.id, cPrice.id);
    expect(p1.values[idx('ABB')]).toBe(100);
    expect(p1.values[idx('SIEMENS')]).toBe(90);
    expect(p1.diff).toBe('different');
    expect(p1.lowest).toEqual([idx('SIEMENS')]);
    expect(p1.highest).toEqual([idx('ABB')]);
    expect(line(r2.id, cPrice.id).diff).toBe('same');
    expect(line(r1.id, cNote.id).diff).toBe('partial'); // only ABB answered
    expect(line(r2.id, cNote.id).diff).toBe('empty');
    const abb = c.vendors[idx('ABB')];
    expect(abb).toMatchObject({ status: 'IN_PROGRESS', inputCells: 4, filledCells: 3, completionPct: 75, pendingRequired: 0 });
    expect(c.vendors[idx('SIEMENS')]).toMatchObject({ filledCells: 2, completionPct: 50, pendingRequired: 0 });
    expect(c.totals).toMatchObject({ lines: 4, different: 1, same: 1, partial: 1, empty: 1 });
  });

  it('filters by vendor and worksheet, and keeps vendors independent', async () => {
    const only = (await ok(admin(`/api/admin/comparison/${m.id}?vendorIds=${abbId}`))).comparison;
    expect(only.vendors).toHaveLength(1);
    expect(only.vendors[0].vendorCode).toBe('ABB');
    expect(only.assigned).toHaveLength(2); // the filter list still offers every assigned vendor
    expect(only.lines.every((l: any) => l.values.length === 1)).toBe(true);
    const sheet = (await ok(admin(`/api/admin/comparison/${m.id}?sheetId=${m.sheetId}`))).comparison;
    expect(sheet.lines).toHaveLength(4);
    expect((await admin(`/api/admin/comparison/${m.id}?sheetId=${randomUUID()}`)).status).toBe(404);
    expect((await admin(`/api/admin/comparison/${randomUUID()}`)).status).toBe(404);
    expect((await admin(`/api/admin/comparison/${m.id}?vendorIds=nope`)).status).toBe(422);
  });

  it('ignores revoked assignments and other workbooks', async () => {
    const [other] = await db.select().from(s.vendors).where(eq(s.vendors.code, 'ABB'));
    expect(other).toBeTruthy();
    const cat2 = (await ok(admin('/api/admin/categories', 'POST', { code: 'BHQ_CMP2', name: 'Other' }), 201)).category.id;
    const b2 = await ok(admin('/api/admin/master-workbooks', 'POST', { name: 'Other master', categoryId: cat2 }), 201);
    await ok(admin(`/api/admin/master-workbooks/${b2.workbook.id}/assignments`, 'POST', { vendorIds: [abbId], userIds: await userIdsOf(db, [abbId]) }));
    const c2 = (await ok(admin(`/api/admin/comparison/${b2.workbook.id}`))).comparison;
    expect(c2.vendors.map((v: any) => v.vendorCode)).toEqual(['ABB']);
    expect(c2.vendors[0].workbookCode).toContain('BHQ_CMP2'); // the right workbook, not ABB's other one
    await db.update(s.vendorAssignments).set({ status: 'REVOKED' }).where(eq(s.vendorAssignments.masterWorkbookId, b2.workbook.id));
    expect((await ok(admin(`/api/admin/comparison/${b2.workbook.id}`))).comparison.vendors).toEqual([]);
  });

  it('overview lists workbooks with assignments and filters by category and vendor', async () => {
    const all = (await ok(admin('/api/admin/comparison'))).workbooks as any[];
    const mine = all.find((w) => w.masterWorkbookId === m.id);
    expect(mine).toMatchObject({ vendorCount: 2, inProgress: 2, submitted: 0, categoryCode: 'BHQ_CMP' });
    const byCat = (await ok(admin(`/api/admin/comparison?categoryId=${mine.categoryId}`))).workbooks as any[];
    expect(byCat.every((w) => w.categoryId === mine.categoryId)).toBe(true);
    const byVendor = (await ok(admin(`/api/admin/comparison?vendorId=${sieId}`))).workbooks as any[];
    expect(byVendor.some((w) => w.masterWorkbookId === m.id)).toBe(true);
  });

  it('is Admin-only', async () => {
    expect((await as(abbCookie, `/api/admin/comparison/${m.id}`)).status).toBeGreaterThanOrEqual(401);
    expect((await as(abbCookie, '/api/admin/comparison')).status).toBeGreaterThanOrEqual(401);
    expect((await call(`/api/admin/comparison/${m.id}`)).status).toBe(401);
  });
});

describe('Phase 8: export audit', () => {
  it('records Admin downloads with the right workbook and vendor, and is Admin-only', async () => {
    const w = ((await as(abbCookie, '/api/vendor/workbooks')).body.workbooks as any[]).find((x) => x.code.startsWith('BHQ_CMP_'));
    await ok(admin('/api/admin/exports', 'POST', { kind: 'vendor_workbook', id: w.id, format: 'pdf', fileName: 'x.pdf' }), 201);
    await ok(admin('/api/admin/exports', 'POST', { kind: 'master_workbook', id: m.id, format: 'xlsx' }), 201);
    await ok(admin('/api/admin/exports', 'POST', { kind: 'comparison', id: m.id, format: 'xlsx' }), 201);
    const logs = await db.select().from(s.activityLogs);
    const vend = logs.find((l) => l.action === 'export.vendor_workbook');
    expect(vend).toMatchObject({ vendorWorkbookId: w.id, vendorId: abbId, masterWorkbookId: m.id });
    expect(vend?.metadata).toMatchObject({ format: 'pdf', fileName: 'x.pdf' });
    expect(logs.some((l) => l.action === 'export.master_workbook' && l.masterWorkbookId === m.id)).toBe(true);
    expect(logs.some((l) => l.action === 'export.comparison')).toBe(true);
    expect((await admin('/api/admin/exports', 'POST', { kind: 'comparison', id: randomUUID(), format: 'xlsx' })).status).toBe(404);
    expect((await admin('/api/admin/exports', 'POST', { kind: 'bogus', id: m.id, format: 'xlsx' })).status).toBe(422);
    expect((await as(abbCookie, '/api/admin/exports', 'POST', { kind: 'comparison', id: m.id, format: 'xlsx' })).status).toBeGreaterThanOrEqual(401);
  });
});
