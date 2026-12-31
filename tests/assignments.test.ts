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
let vendorCookie: string;
let siemensCookie: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  const method = init.method ?? 'GET';
  const headers = new Headers({
    host: 'bhq.example.test',
    'x-forwarded-proto': 'https',
  });
  if (init.cookie) headers.set('cookie', init.cookie);
  if (method !== 'GET') headers.set('origin', ORIGIN);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  const hit = resolveRoute(new URL(ORIGIN + path).pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  return hit.route.handle(
    new Request(ORIGIN + path, {
      method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }),
    openDb,
    hit.params,
  );
}
async function login(email: string, password: string) {
  const res = await call('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}
/** Admin call: returns { status, body }. */
async function admin(path: string, method = 'GET', body?: unknown) {
  const res = await call(path, {
    method,
    ...(body === undefined ? {} : { body }),
    cookie: adminCookie,
  });
  return { status: res.status, body: (await res.json()) as any };
}
const ok = async (p: ReturnType<typeof admin>, status = 200) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};


let abbId: string;
let siemensId: string;
let suspendedId: string;
const activeAssignable = (o: any) => (o.vendors as any[]).map((v) => v.code);

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  const basics = await seedBasics(db);
  abbId = basics.abb.id;
  siemensId = basics.siemens.id;
  const [sus] = await db.insert(s.vendors).values({ code: 'OLDCO', name: 'Old Co', status: 'SUSPENDED' }).returning();
  suspendedId = sus!.id;
  adminCookie = await login('admin@example.test', ADMIN_PASSWORD);
  vendorCookie = await login('user@abb.example.test', VENDOR_PASSWORD);
  siemensCookie = await login('user@siemens.example.test', VENDOR_PASSWORD);
});
afterAll(() => t.close());

const col = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), header: 'Col', dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, width: 120, choices: [] as string[], defaultValue: null, currency: null, validation: null, ...over });
const row = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), height: null, vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false, ...over });
const config = { merges: [], freezeRows: 0, freezeColumns: 0 };
const as = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await call(path, { method, cookie, ...(body === undefined ? {} : { body }) });
  return { status: res.status, body: (await res.json()) as any };
};

async function category(code: string) {
  return (await ok(admin('/api/admin/categories', 'POST', { code, name: code }), 201)).category.id as string;
}
/** A master workbook with permission-rich content: editable price (required), locked master item, hidden margin, a locked row. */
async function master(categoryId: string, name: string) {
  const b = await ok(admin('/api/admin/master-workbooks', 'POST', { name, categoryId }), 201);
  const sheetId = b.sheets[0].id as string;
  const cItem = col({ header: 'Item', owner: 'MASTER' });
  const cPrice = col({ header: 'Price', owner: 'VENDOR', dataType: 'NUMBER', isRequired: true });
  const cSecret = col({ header: 'Margin', owner: 'MASTER', visibleToVendors: false });
  const rOpen = row();
  const rLocked = row({ isLocked: true });
  await ok(
    admin(`/api/admin/sheets/${sheetId}/document`, 'PUT', {
      baseRevision: 0,
      columns: [cItem, cPrice, cSecret],
      rows: [rOpen, rLocked],
      cells: [
        { r: 0, c: 0, v: 'Cable', s: 's1' },
        { r: 0, c: 2, v: 'SECRET 42%' },
        { r: 1, c: 0, v: 'Lamp' },
      ],
      styles: { s1: { bl: 1 } },
      config,
    }),
  );
  return { id: b.workbook.id as string, code: b.workbook.code as string, sheetId, rOpen, rLocked, cItem, cPrice, cSecret };
}
const assign = async (masterId: string, vendorIds: string[]) => admin(`/api/admin/master-workbooks/${masterId}/assignments`, 'POST', { vendorIds, userIds: await userIdsOf(db, vendorIds) });
const masterCellCount = async () => (await db.select().from(s.masterCells)).length;

describe('Phase 5: vendor assignment and workbook generation', () => {
  let plcCat: string;
  let cctvCat: string;
  let m1: Awaited<ReturnType<typeof master>>;

  it('lists only ACTIVE vendors as assignable', async () => {
    plcCat = await category('BHQ_PLC');
    cctvCat = await category('BHQ_CCTV');
    // Vendors are separate per department: only the package's own department's vendors are offered.
    const [cat] = await db.select().from(s.procurementCategories).where(eq(s.procurementCategories.id, plcCat));
    await db.update(s.vendors).set({ departmentId: cat!.departmentId });
    m1 = await master(plcCat, 'PLC master');
    const o = await ok(admin(`/api/admin/master-workbooks/${m1.id}/assignments`));
    expect(activeAssignable(o).sort()).toEqual(['ABB', 'SIEMENS']);
    expect(o.assignments).toEqual([]);
    expect(o.categoryCode).toBe('BHQ_PLC');
  });

  it('generates one independent workbook per selected vendor, named from the master category, in one request', async () => {
    const r = await ok(assign(m1.id, [abbId, siemensId]));
    expect(r.results.map((x: any) => [x.workbookCode, x.outcome]).sort()).toEqual([['BHQ_PLC_ABB', 'created'], ['BHQ_PLC_SIEMENS', 'created']]);
    expect(r.assignments).toHaveLength(2);
    const abb = r.assignments.find((a: any) => a.vendorCode === 'ABB');
    expect(abb).toMatchObject({ fileName: 'BHQ_PLC_ABB.xlsx', assignmentStatus: 'ACTIVE', workbookStatus: 'NOT_STARTED', sheetCount: 1, submission: null });
    expect(r.vendors.every((v: any) => v.assigned)).toBe(true);
  });

  it('is idempotent: assigning the same vendors again creates nothing new', async () => {
    const before = (await db.select().from(s.vendorWorkbooks)).length;
    const r = await ok(assign(m1.id, [abbId, siemensId]));
    expect(r.results.every((x: any) => x.outcome === 'unchanged' && x.sheetsAdded === 0)).toBe(true);
    expect((await db.select().from(s.vendorWorkbooks)).length).toBe(before);
  });

  it('gives each vendor exactly the master structure, with permissions, validations and formatting intact', async () => {
    const list = (await as(vendorCookie, '/api/vendor/workbooks')).body.workbooks as any[];
    const mine = list.find((w) => w.code === 'BHQ_PLC_ABB');
    expect(mine).toBeTruthy();
    expect(mine.packageCode).toBe('BHQ_PLC');
    const doc = (await as(vendorCookie, `/api/vendor/workbooks/${mine.id}/sheets/${m1.sheetId}/document`)).body.document;
    expect(JSON.stringify(doc)).not.toContain('SECRET'); // hidden column stays hidden
    expect(doc.columns.filter((c: any) => !c.vendorComment).map((c: any) => c.header)).toEqual(['Item', 'Price']); // plus the vendor's own comment column, added automatically at allotment
    expect(doc.columns.some((c: any) => c.vendorComment)).toBe(true);
    expect(doc.columns.find((c: any) => c.header === 'Price')).toMatchObject({ owner: 'VENDOR', isRequired: true, dataType: 'NUMBER' });
    expect(doc.rows.some((r: any) => r.isLocked)).toBe(true);
    expect(doc.styles).toBeTruthy();
    expect(doc.canEdit).toBe(true);
  });

  it('keeps vendor answers separate: never in the master, never visible to or writable by another vendor', async () => {
    const abbWb = ((await as(vendorCookie, '/api/vendor/workbooks')).body.workbooks as any[]).find((w) => w.code === 'BHQ_PLC_ABB');
    const sieWb = ((await as(siemensCookie, '/api/vendor/workbooks')).body.workbooks as any[]).find((w) => w.code === 'BHQ_PLC_SIEMENS');
    const masterBefore = await masterCellCount();
    const save = await as(vendorCookie, `/api/vendor/workbooks/${abbWb.id}/sheets/${m1.sheetId}/responses`, 'PUT', {
      edits: [{ rowId: m1.rOpen.id, columnId: m1.cPrice.id, value: 123, expectedVersion: 0 }],
    });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    expect(await masterCellCount()).toBe(masterBefore);
    const masterDoc = (await ok(admin(`/api/admin/sheets/${m1.sheetId}/document`))).document;
    expect(masterDoc.cells.some((c: any) => c.v === 123)).toBe(false); // ids/timestamps may contain "123", so compare values
    const sieDoc = (await as(siemensCookie, `/api/vendor/workbooks/${sieWb.id}/sheets/${m1.sheetId}/document`)).body.document;
    expect(sieDoc.cells.find((c: any) => c.r === 0 && c.c === 1)?.v ?? null).not.toBe(123);
    // Siemens cannot open or write ABB's workbook (404, existence not revealed)
    expect((await as(siemensCookie, `/api/vendor/workbooks/${abbWb.id}/sheets/${m1.sheetId}/document`)).status).toBe(404);
    expect((await as(siemensCookie, `/api/vendor/workbooks/${abbWb.id}/sheets/${m1.sheetId}/responses`, 'PUT', { edits: [{ rowId: m1.rOpen.id, columnId: m1.cPrice.id, value: 1, expectedVersion: 0 }] })).status).toBe(404);
    // a vendor still cannot write a locked row of its own workbook
    const locked = await as(vendorCookie, `/api/vendor/workbooks/${abbWb.id}/sheets/${m1.sheetId}/responses`, 'PUT', { edits: [{ rowId: m1.rLocked.id, columnId: m1.cPrice.id, value: 5, expectedVersion: 0 }] });
    expect(locked.status).toBeGreaterThanOrEqual(400);
  });

  it('shows the Admin each vendor’s assignment, workbook and submission status', async () => {
    let o = await ok(admin(`/api/admin/master-workbooks/${m1.id}/assignments`));
    const abbRow = () => o.assignments.find((a: any) => a.vendorCode === 'ABB');
    expect(abbRow().lastActivityAt).toBeTruthy();
    expect(abbRow().workbookStatus).toBe('IN_PROGRESS');
    expect(abbRow().submission).toBeNull();
    const sub = await as(vendorCookie, `/api/vendor/workbooks/${abbRow().vendorWorkbookId}/submit`, 'POST');
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    o = await ok(admin(`/api/admin/master-workbooks/${m1.id}/assignments`));
    expect(abbRow().workbookStatus).toBe('SUBMITTED');
    expect(abbRow().submission).toMatchObject({ round: 1, status: 'SUBMITTED' });
    expect(o.assignments.find((a: any) => a.vendorCode === 'SIEMENS').workbookStatus).toBe('NOT_STARTED');
  });

  it('lets one vendor receive workbooks from several categories, and numbers a second master of the same category', async () => {
    const m2 = await master(cctvCat, 'CCTV master');
    const r = await ok(assign(m2.id, [abbId]));
    expect(r.results[0].workbookCode).toBe('BHQ_CCTV_ABB');
    const m3 = await master(plcCat, 'PLC master two');
    const r3 = await ok(assign(m3.id, [abbId]));
    expect(r3.results[0].workbookCode).toBe('BHQ_PLC_ABB_2');
    const mine = ((await as(vendorCookie, '/api/vendor/workbooks')).body.workbooks as any[]).map((w) => w.code).sort();
    expect(mine).toEqual(['BHQ_CCTV_ABB', 'BHQ_PLC_ABB', 'BHQ_PLC_ABB_2']);
    // Siemens sees none of them
    expect(((await as(siemensCookie, '/api/vendor/workbooks')).body.workbooks as any[]).map((w) => w.code)).toEqual(['BHQ_PLC_SIEMENS']);
  });

  it('adds worksheets created in the master after the first assignment when the vendor is assigned again', async () => {
    await ok(admin(`/api/admin/master-workbooks/${m1.id}/sheets`, 'POST', { name: 'Commercial' }), 201);
    const r = await ok(assign(m1.id, [abbId, siemensId]));
    expect(r.results.every((x: any) => x.sheetsAdded === 1)).toBe(true);
    expect(r.assignments.every((a: any) => a.sheetCount === 2)).toBe(true);
  });

  it('rejects bad requests: inactive or unknown vendors, empty list, non-admins, archived masters', async () => {
    const m = await master(plcCat, 'Reject master');
    expect((await assign(m.id, [suspendedId])).status).toBe(422);
    expect((await assign(m.id, [randomUUID()])).status).toBe(422);
    expect((await assign(m.id, [])).status).toBe(422);
    expect((await as(vendorCookie, `/api/admin/master-workbooks/${m.id}/assignments`, 'POST', { vendorIds: [abbId] })).status).toBe(403);
    expect((await as(vendorCookie, `/api/admin/master-workbooks/${m.id}/assignments`)).status).toBe(403);
    expect((await assign(randomUUID(), [abbId])).status).toBe(404);
    // nothing was created by the failed requests
    expect((await db.select().from(s.vendorAssignments).where(eq(s.vendorAssignments.masterWorkbookId, m.id))).length).toBe(0);
    await ok(admin(`/api/admin/master-workbooks/${m.id}`, 'PATCH', { archived: true }));
    expect((await assign(m.id, [abbId])).status).toBe(409);
  });

  it('is all-or-nothing: one invalid vendor in the list creates no workbooks for the valid ones', async () => {
    const m = await master(plcCat, 'Atomic master');
    expect((await assign(m.id, [abbId, suspendedId])).status).toBe(422);
    expect((await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.masterWorkbookId, m.id))).length).toBe(0);
  });

  it('keeps the Preview safeguard: a non-TEST_ master or vendor cannot be assigned in a Preview deployment', async () => {
    const m = await master(plcCat, 'Preview master');
    const prev = process.env.VERCEL_ENV;
    process.env.VERCEL_ENV = 'preview';
    try {
      const r = await assign(m.id, [abbId]);
      expect(r.status).toBe(403);
      expect(r.body.error?.code ?? r.body.code).toBe('test_records_only');
    } finally {
      if (prev === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prev;
    }
    expect((await db.select().from(s.vendorAssignments).where(eq(s.vendorAssignments.masterWorkbookId, m.id))).length).toBe(0);
  });
});

describe('Master workbook publish and the Vendors tab', () => {
  it('publishes a DRAFT master (DRAFT -> PUBLISHED), bumps the version and records an audit entry', async () => {
    const m = await master(await category('BHQ_PUB'), 'Publish master');
    const before = await ok(admin(`/api/admin/master-workbooks/${m.id}`));
    expect(before.workbook.status).toBe('DRAFT');
    expect(before.workbook.currentVersion).toBe(0);
    const pub = await ok(admin(`/api/admin/master-workbooks/${m.id}`, 'PATCH', { publish: true }));
    expect(pub.workbook.status).toBe('PUBLISHED');
    expect(pub.workbook.currentVersion).toBe(1);
    const again = await ok(admin(`/api/admin/master-workbooks/${m.id}`, 'PATCH', { publish: true }));
    expect(again.workbook.currentVersion).toBe(2);
    const log = await db.select().from(s.activityLogs).where(eq(s.activityLogs.action, 'master_workbook.published'));
    expect(log.length).toBeGreaterThanOrEqual(2);
  });

  it('refuses to publish an archived workbook and vendors cannot publish', async () => {
    const m = await master(await category('BHQ_PUB2'), 'Archived master');
    await ok(admin(`/api/admin/master-workbooks/${m.id}`, 'PATCH', { archived: true }));
    expect((await admin(`/api/admin/master-workbooks/${m.id}`, 'PATCH', { publish: true })).status).toBe(409);
    const v = await as(vendorCookie, `/api/admin/master-workbooks/${m.id}`, 'PATCH', { publish: true });
    expect([401, 403]).toContain(v.status);
  });

  it("lists a vendor's assigned workbooks on the vendor detail and a count in the vendor list", async () => {
    const m = await master(await category('BHQ_VT'), 'Vendors tab master');
    await ok(assign(m.id, [abbId]));
    const d = await ok(admin(`/api/admin/vendors/${abbId}`));
    const w = (d.workbooks as any[]).find((x) => x.workbookCode === 'BHQ_VT_ABB');
    expect(w).toMatchObject({ fileName: 'BHQ_VT_ABB.xlsx', workbookStatus: 'NOT_STARTED', masterWorkbookId: m.id, categoryCode: 'BHQ_VT', sheetCount: 1, submission: null });
    expect((d.workbooks as any[]).every((x) => x.workbookCode)).toBe(true);
    const list = await ok(admin('/api/admin/vendors'));
    const abb = (list.vendors as any[]).find((v) => v.id === abbId);
    expect(abb.workbookCount).toBe(d.workbooks.length);
    const sie = await ok(admin(`/api/admin/vendors/${suspendedId}`));
    expect(sie.workbooks).toEqual([]);
  });
});

describe('Editable codes and Admin-chosen passwords', () => {
  it('correcting a category code renames the vendor workbooks that were built from it', async () => {
    const cat = await category('BHQ_WRONG');
    const m = await master(cat, 'Code fix master');
    await ok(assign(m.id, [abbId, siemensId]));
    const r = await ok(admin(`/api/admin/categories/${cat}`, 'PATCH', { code: 'BHQ_RIGHT' }));
    expect(r.category.code).toBe('BHQ_RIGHT');
    const codes = (await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.masterWorkbookId, m.id))).map((w) => w.code).sort();
    expect(codes).toEqual(['BHQ_RIGHT_ABB', 'BHQ_RIGHT_SIEMENS']);
    const dup = await admin(`/api/admin/categories/${cat}`, 'PATCH', { code: 'BHQ_PLC' });
    expect(dup.status).toBe(409);
  });

  it('correcting a vendor code renames its workbooks; a master workbook code can be edited', async () => {
    const [v] = await db.insert(s.vendors).values({ code: 'WRONGV', name: 'Typo Co' }).returning();
    const m = await master(await category('BHQ_VC'), 'Vendor code master');
    await ok(assign(m.id, [v!.id]));
    expect((await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.vendorId, v!.id)))[0]!.code).toBe('BHQ_VC_WRONGV');
    await ok(admin(`/api/admin/vendors/${v!.id}`, 'PATCH', { code: 'RIGHTV' }));
    expect((await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.vendorId, v!.id)))[0]!.code).toBe('BHQ_VC_RIGHTV');
    const w = await ok(admin(`/api/admin/master-workbooks/${m.id}`, 'PATCH', { code: 'bhq_vc_fixed' }));
    expect(w.workbook.code).toBe('BHQ_VC_FIXED');
  });

  it('lets the Admin set the first password of a vendor user (still forced to change it)', async () => {
    const r = await ok(admin(`/api/admin/vendors/${abbId}/users`, 'POST', { email: 'manual@abb.example.test', displayName: 'Manual User', password: 'Chosen-Passw0rd-Long!' }), 201);
    expect(r.user.mustChangePassword).toBe(true);
    const cookie = await login('manual@abb.example.test', 'Chosen-Passw0rd-Long!');
    expect(cookie).toContain('=');
    const short = await admin(`/api/admin/vendors/${abbId}/users`, 'POST', { email: 'short@abb.example.test', displayName: 'Short', password: 'abc' });
    expect(short.status).toBe(422);
  });
});

describe('Vendor + login creation is all-or-nothing; one login sees every category', () => {
  const vendorCount = async (code: string) => (await db.select().from(s.vendors).where(eq(s.vendors.code, code))).length;

  it('creates nothing when the login is invalid or a duplicate', async () => {
    const shortPw = await admin('/api/admin/vendors', 'POST', { code: 'ATOM1', name: 'Atom One', login: { email: 'a1@atom.example.test', displayName: 'A One', password: 'short' } });
    expect(shortPw.status).toBe(422);
    const badMail = await admin('/api/admin/vendors', 'POST', { code: 'ATOM2', name: 'Atom Two', login: { email: 'not-an-email', displayName: 'A Two' } });
    expect(badMail.status).toBe(422);
    const dupMail = await admin('/api/admin/vendors', 'POST', { code: 'ATOM3', name: 'Atom Three', login: { email: 'user@abb.example.test', displayName: 'A Three' } });
    expect(dupMail.status).toBe(409);
    for (const c of ['ATOM1', 'ATOM2', 'ATOM3']) expect(await vendorCount(c)).toBe(0);
    const prev = process.env.VERCEL_ENV;
    process.env.VERCEL_ENV = 'preview';
    try {
      const nonTest = await admin('/api/admin/vendors', 'POST', { code: 'TEST_ATOM4', name: 'Atom Four', login: { email: 'abb@gmail.com', displayName: 'A Four' } });
      expect(nonTest.status).toBe(422);
      expect(await vendorCount('TEST_ATOM4')).toBe(0);
    } finally {
      if (prev === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prev;
    }
  });

  it('creates the vendor and its login together, and that one login sees workbooks of several categories', async () => {
    const r = await ok(admin('/api/admin/vendors', 'POST', { code: 'MULTI', name: 'Multi Co', login: { email: 'boss@multi.example.test', displayName: 'Multi Boss', password: 'Multi-Passw0rd-Long!' } }), 201);
    expect(r.login).toEqual({ email: 'boss@multi.example.test', password: 'Multi-Passw0rd-Long!' });
    const plc = await master(await category('BHQ_MPLC'), 'Multi PLC');
    const cctv = await master(await category('BHQ_MCCTV'), 'Multi CCTV');
    await ok(assign(plc.id, [r.vendor.id]));
    await ok(assign(cctv.id, [r.vendor.id]));
    await db.update(s.users).set({ mustChangePassword: false }).where(eq(s.users.email, 'boss@multi.example.test')); // skip the forced first-login change here
    const cookie = await login('boss@multi.example.test', 'Multi-Passw0rd-Long!');
    const list = ((await as(cookie, '/api/vendor/workbooks')).body.workbooks as any[]).map((w) => w.code).sort();
    expect(list).toEqual(['BHQ_MCCTV_MULTI', 'BHQ_MPLC_MULTI']);
  });
});

describe('Admin freezes or removes one vendor of a master workbook', () => {
  it('freeze: the vendor still sees the workbook but cannot edit or submit; unfreeze gives editing back', async () => {
    const m = await master(await category('BHQ_FRZ'), 'Freeze master');
    await db.update(s.vendors).set({ departmentId: (await db.select().from(s.procurementCategories).where(eq(s.procurementCategories.code, 'BHQ_FRZ')))[0]!.departmentId });
    await ok(assign(m.id, [abbId]));
    const a = (await ok(admin(`/api/admin/master-workbooks/${m.id}/assignments`))).assignments[0];
    const wb = ((await as(vendorCookie, '/api/vendor/workbooks')).body.workbooks as any[]).find((w) => w.code === 'BHQ_FRZ_ABB');
    const edit = (value: number) => as(vendorCookie, `/api/vendor/workbooks/${wb.id}/sheets/${m.sheetId}/responses`, 'PUT', { edits: [{ rowId: m.rOpen.id, columnId: m.cPrice.id, value, expectedVersion: 0 }] });
    expect((await as(vendorCookie, `/api/vendor/workbooks/${wb.id}`)).body.workbook.canEdit).toBe(true);

    await ok(admin(`/api/admin/assignments/${a.assignmentId}/freeze`, 'PUT', { frozen: true }));
    const frozen = (await as(vendorCookie, `/api/vendor/workbooks/${wb.id}`)).body.workbook;
    expect(frozen.canEdit).toBe(false);
    expect(frozen.frozen).toBe(true);
    expect((await as(vendorCookie, `/api/vendor/workbooks/${wb.id}/sheets/${m.sheetId}/document`)).status).toBe(200); // still visible
    expect((await edit(7)).status).toBe(409);
    expect((await as(vendorCookie, `/api/vendor/workbooks/${wb.id}/submit`, 'POST', {})).status).toBe(409);
    const report = (await ok(admin('/api/admin/reports/connections'))).assignments.find((x: any) => x.assignmentId === a.assignmentId);
    expect(report.frozen).toBe(true);

    await ok(admin(`/api/admin/assignments/${a.assignmentId}/freeze`, 'PUT', { frozen: false }));
    expect((await as(vendorCookie, `/api/vendor/workbooks/${wb.id}`)).body.workbook.canEdit).toBe(true);
    expect((await edit(8)).status).toBe(200);
    // only the Admin may freeze
    expect((await as(vendorCookie, `/api/admin/assignments/${a.assignmentId}/freeze`, 'PUT', { frozen: true })).status).toBeGreaterThanOrEqual(400);
  });

  it('remove: the vendor loses access at once, the data stays, and assigning again brings it back', async () => {
    const m = await master(await category('BHQ_RMV'), 'Remove master');
    await db.update(s.vendors).set({ departmentId: (await db.select().from(s.procurementCategories).where(eq(s.procurementCategories.code, 'BHQ_RMV')))[0]!.departmentId });
    await ok(assign(m.id, [abbId]));
    const a = (await ok(admin(`/api/admin/master-workbooks/${m.id}/assignments`))).assignments[0];
    const wb = ((await as(vendorCookie, '/api/vendor/workbooks')).body.workbooks as any[]).find((w) => w.code === 'BHQ_RMV_ABB');
    expect((await as(vendorCookie, `/api/vendor/workbooks/${wb.id}`)).status).toBe(200);

    expect((await as(vendorCookie, `/api/admin/assignments/${a.assignmentId}`, 'DELETE', {})).status).toBeGreaterThanOrEqual(400);
    expect((await admin(`/api/admin/assignments/${a.assignmentId}`, 'DELETE', {})).status).toBe(200);
    expect((await as(vendorCookie, `/api/vendor/workbooks/${wb.id}`)).status).toBe(404);
    expect(((await as(vendorCookie, '/api/vendor/workbooks')).body.workbooks as any[]).some((w) => w.code === 'BHQ_RMV_ABB')).toBe(false);
    expect((await ok(admin(`/api/admin/master-workbooks/${m.id}/assignments`))).assignments).toEqual([]); // no longer listed as assigned
    expect((await db.select().from(s.vendorAssignments).where(eq(s.vendorAssignments.id, a.assignmentId)))[0]!.status).toBe('REVOKED');
    expect((await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.id, wb.id))).length).toBe(1); // kept

    await ok(assign(m.id, [abbId]));
    expect((await as(vendorCookie, `/api/vendor/workbooks/${wb.id}`)).status).toBe(200);
  });
});

describe('Admin sets an Excel password for a vendor workbook', () => {
  it('the Admin reads it back; the vendor only ever gets a salted hash; set by default; removable', async () => {
    const m = await master(await category('BHQ_XPW'), 'Excel password master');
    await db.update(s.vendors).set({ departmentId: (await db.select().from(s.procurementCategories).where(eq(s.procurementCategories.code, 'BHQ_XPW')))[0]!.departmentId });
    await ok(assign(m.id, [abbId]));
    const wb = ((await as(vendorCookie, '/api/vendor/workbooks')).body.workbooks as any[]).find((w) => w.code === 'BHQ_XPW_ABB');
    const url = `/api/admin/vendor-workbooks/${wb.id}/excel-password`;

    // every new vendor workbook has its own password from the start; assigning again does not change it
    const first = (await ok(admin(url))).password as string;
    expect(first).toMatch(/^[A-HJKMNP-Za-hjkmnp-z2-9]{10}$/);
    expect((await as(vendorCookie, `/api/vendor/workbooks/${wb.id}`)).body.workbook.excelProtection).toMatchObject({ algorithmName: 'SHA-512' });
    await ok(assign(m.id, [abbId]));
    expect((await ok(admin(url))).password).toBe(first);

    await ok(admin(url, 'PUT', { password: 'Secret#123' }));
    expect((await ok(admin(url))).password).toBe('Secret#123');
    const vendorView = await as(vendorCookie, `/api/vendor/workbooks/${wb.id}`);
    const prot = vendorView.body.workbook.excelProtection;
    expect(prot).toMatchObject({ algorithmName: 'SHA-512', spinCount: 100000 });
    expect(prot.hashValue).toBeTruthy();
    expect(JSON.stringify(vendorView.body)).not.toContain('Secret#123');
    const report = (await ok(admin('/api/admin/reports/connections'))).assignments.find((x: any) => x.vendorWorkbookId === wb.id);
    expect(report.hasExcelPassword).toBe(true);
    // the Packages page shows where the workbook stands and since when it is allotted
    expect(report.vendorWorkbookStatus).toBe('NOT_STARTED');
    expect(Number.isNaN(Date.parse(report.assignedAt))).toBe(false);
    expect(report.lastActivityAt === null || !Number.isNaN(Date.parse(report.lastActivityAt))).toBe(true);
    expect(JSON.stringify(report)).not.toContain('Secret#123');

    // vendors may neither read nor set it
    expect((await as(vendorCookie, url)).status).toBeGreaterThanOrEqual(400);
    expect((await as(vendorCookie, url, 'PUT', { password: 'x' })).status).toBeGreaterThanOrEqual(400);
    expect((await admin(url, 'PUT', { password: '' })).status).toBe(422);

    await ok(admin(url, 'PUT', { password: null }));
    await ok(assign(m.id, [abbId])); // removed on purpose: it stays off
    expect((await ok(admin(url))).password).toBeNull();
    expect((await as(vendorCookie, `/api/vendor/workbooks/${wb.id}`)).body.workbook.excelProtection).toBeNull();
  });

  it('a file built with the password asks for it on every worksheet, the Index too, with locked cells locked', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const { buildWorkbookXlsx } = await import('../src/lib/export/xlsx.js');
    const { excelProtectionHash } = await import('../server/services/excel-password.js');
    const col = (id: string, owner: string) => ({ id, position: 1, width: 100, hidden: false, header: id, dataType: 'TEXT', owner, isRequired: false, visibleToVendors: true, choices: [], locked: null });
    const sheet = (name: string) => ({ name, columns: [col('Spec', 'MASTER'), col('Answer', 'VENDOR')], rows: [{ id: 'r0', position: 1 }, { id: 'r1', position: 2 }], cells: [{ r: 0, c: 0, v: 'Spec' }, { r: 0, c: 1, v: 'Answer' }, { r: 1, c: 0, v: 'fixed' }], styles: {}, config: { merges: [], freezeRows: 1, freezeColumns: 0 } });
    const bytes = await buildWorkbookXlsx({ info: { title: 't', facts: [] }, sheets: [sheet('One'), sheet('Two')] as never }, { infoSheet: false, index: true, protect: { canEdit: true, password: 'Secret#123' } });
    const file = new ExcelJS.Workbook();
    await file.xlsx.load(bytes);
    expect(file.worksheets.map((w) => w.name)).toEqual(['Index', 'One', 'Two']);
    for (const w of file.worksheets) {
      const p = (w as unknown as { sheetProtection: { sheet: boolean; saltValue: string; hashValue: string } }).sheetProtection;
      expect(p.sheet).toBe(true);
      expect(p.hashValue).toBe(excelProtectionHash('Secret#123', p.saltValue).hashValue);
    }
    expect(file.getWorksheet('One')!.getCell('B2').protection?.locked).toBe(false);
    expect(file.getWorksheet('One')!.getCell('A2').protection?.locked).not.toBe(false);
  });

  it('the hash is exactly what Excel / ExcelJS writes for the same password and salt', async () => {
    const { excelProtectionHash } = await import('../server/services/excel-password.js');
    const ExcelJS = (await import('exceljs')).default;
    const ws = new ExcelJS.Workbook().addWorksheet('a');
    await ws.protect('Secret#123', {});
    const ref = (ws as unknown as { sheetProtection: { saltValue: string; hashValue: string } }).sheetProtection;
    expect(excelProtectionHash('Secret#123', ref.saltValue).hashValue).toBe(ref.hashValue);
    expect(excelProtectionHash('other', ref.saltValue).hashValue).not.toBe(ref.hashValue);
  });
});

describe('Admin checks and imports an Excel file the vendor returned by e-mail', () => {
  it('reports deleted / added rows and changed locked cells, imports only the allowed answers, and records the submission', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const { buildWorkbookXlsx } = await import('../src/lib/export/xlsx.js');
    const { parseReturnedExcel } = await import('../src/lib/export/returned-excel.js');
    const m = await master(await category('BHQ_RET'), 'Returned master');
    await ok(admin(`/api/admin/master-workbooks/${m.id}/review-column`, 'POST', { kind: 'vendor', header: 'Vendor comment dt: {{date}}' }));
    await ok(admin(`/api/admin/master-workbooks/${m.id}/review-column`, 'POST', { kind: 'admin', header: 'JSW comments dt: {{date}}' }));
    await db.update(s.vendors).set({ departmentId: (await db.select().from(s.procurementCategories).where(eq(s.procurementCategories.code, 'BHQ_RET')))[0]!.departmentId });
    await ok(assign(m.id, [abbId]));
    const wb = ((await as(vendorCookie, '/api/vendor/workbooks')).body.workbooks as any[]).find((w) => w.code === 'BHQ_RET_ABB');

    // the file the Admin e-mails: the vendor's view, with hidden ids
    const doc = (await ok(admin(`/api/admin/vendor-workbooks/${wb.id}/sheets/${m.sheetId}/vendor-view`))).document;
    const sent = await buildWorkbookXlsx({ info: { title: 't', facts: [] }, sheets: [{ ...doc, sheetId: m.sheetId }] }, { infoSheet: false, embedIds: { vendorWorkbookId: wb.id }, protect: { canEdit: true } });

    // the vendor edits it outside the app
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(sent);
    const ws = book.worksheets[0]!;
    ws.getCell('A1').value = 'Cable CHANGED'; // locked
    ws.getCell('B1').value = 55; // allowed answer
    ws.spliceRows(2, 1); // deleted the Lamp row
    ws.getCell('A3').value = 'Extra row'; // added
    const returned = Buffer.from(await book.xlsx.writeBuffer());
    const parsed = await parseReturnedExcel(returned.buffer.slice(returned.byteOffset, returned.byteOffset + returned.byteLength) as ArrayBuffer);

    const post = (apply: boolean, extra: object = {}) => admin(`/api/admin/vendor-workbooks/${wb.id}/returned-excel`, 'POST', { ...parsed, apply, ...extra });
    const check = (await ok(post(false))).report;
    expect(check).toMatchObject({ rowsDeleted: 1, rowsAdded: 1, lockedChanged: 1, answersToImport: 1, answersImported: 0, submitted: false });
    expect(check.message).toContain('Lamp');
    expect(check.message).toContain('Extra row');
    expect(JSON.stringify(check)).not.toContain('SECRET'); // the hidden column never appears
    // a check changes nothing
    expect((await as(vendorCookie, `/api/vendor/workbooks/${wb.id}`)).body.workbook.status).toBe('NOT_STARTED');

    // another workbook's file is refused; a vendor cannot use this
    expect((await admin(`/api/admin/vendor-workbooks/${wb.id}/returned-excel`, 'POST', { ...parsed, workbookId: randomUUID(), apply: false })).status).toBe(409);
    expect((await as(vendorCookie, `/api/admin/vendor-workbooks/${wb.id}/returned-excel`, 'POST', { ...parsed, apply: false })).status).toBeGreaterThanOrEqual(400);

    const { stampText } = await import('../shared/stamp.js');
    const filled1 = new Date(Date.now() - 3 * 86_400_000).toISOString(); // the vendor filled the file days before it was uploaded: that date must show, not today's
    const filled2 = new Date(Date.now() + 3_600_000).toISOString();
    expect((await post(true, { markSubmitted: true })).status).toBe(422); // the date the vendor filled it is required
    expect((await post(false)).status).toBe(200); // nothing was imported by the refused call
    const applied = (await ok(post(true, { markSubmitted: true, filledOn: filled1 }))).report;
    expect(applied).toMatchObject({ answersImported: 1, submitted: true });
    const after = (await as(vendorCookie, `/api/vendor/workbooks/${wb.id}`)).body.workbook;
    expect(after.status).toBe('SUBMITTED');
    const doc2 = (await ok(admin(`/api/admin/vendor-workbooks/${wb.id}/sheets/${m.sheetId}/document`))).document;
    const priceCol = doc2.columns.findIndex((c: any) => c.id === m.cPrice.id);
    expect(doc2.cells.find((c: any) => c.r === 0 && c.c === priceCol).v).toBe(55);
    // the locked cell of the master is untouched
    expect(doc2.cells.find((c: any) => c.r === 0 && c.c === 0).v).toBe('Cable');
    // the date in the header of the vendor comment column is the date the vendor filled the file
    const commentHeader = () => ok(admin(`/api/admin/vendor-workbooks/${wb.id}/sheets/${m.sheetId}/document`)).then((b) => (b.document.columns as any[]).find((c) => c.vendorComment)?.header as string);
    expect(await commentHeader()).toContain(stampText(new Date(filled1), { seconds: false }));
    // the submission carries the date the vendor filled the file, and the Admin can correct it later
    const dateOf = async () => ((await ok(admin(`/api/admin/vendor-workbooks/${wb.id}`))).workbook.submissions[0].submittedAt as string);
    expect(new Date(await dateOf()).toISOString()).toBe(filled1);
    await ok(admin(`/api/admin/vendor-workbooks/${wb.id}/submission-date`, 'PUT', { filledOn: filled2 }));
    expect(new Date(await dateOf()).toISOString()).toBe(filled2);
    expect(await commentHeader()).toContain(stampText(new Date(filled2), { seconds: false }));
    expect((await admin(`/api/admin/vendor-workbooks/${wb.id}/submission-date`, 'PUT', { filledOn: '2099-01-01T12:00:00+05:30' })).status).toBe(409);
    expect((await as(vendorCookie, `/api/admin/vendor-workbooks/${wb.id}/submission-date`, 'PUT', { filledOn: '2026-12-03T12:00:00+05:30' })).status).toBeGreaterThanOrEqual(400);
    // once submitted the Admin can still import (the Admin may edit at any time); the workbook stays submitted
    const changedAgain = { ...parsed, sheets: parsed.sheets.map((sh: any) => ({ ...sh, rows: sh.rows.map((r: any) => ({ ...r, values: r.values.map((v: unknown, i: number) => (i === 1 && r.excelRow === 1 ? 99 : v)) })) })), apply: true };
    const again = (await ok(admin(`/api/admin/vendor-workbooks/${wb.id}/returned-excel`, 'POST', { ...changedAgain, markSubmitted: true, filledOn: filled1 }))).report;
    expect(again).toMatchObject({ answersImported: 1, submitted: false });
    const stillSubmitted = (await ok(admin(`/api/admin/vendor-workbooks/${wb.id}`))).workbook;
    expect(stillSubmitted.status).toBe('SUBMITTED');
    expect(stillSubmitted.submissions).toHaveLength(1);

    // a JSW person writes in the last (Admin) column and the file comes back: that is imported, not reported as a locked cell, also after submission
    const doc4 = (await ok(admin(`/api/admin/vendor-workbooks/${wb.id}/sheets/${m.sheetId}/vendor-view`))).document;
    const sentNow = await buildWorkbookXlsx({ info: { title: 't', facts: [] }, sheets: [{ ...doc4, sheetId: m.sheetId }] }, { infoSheet: false, embedIds: { vendorWorkbookId: wb.id }, protect: { canEdit: false } });
    const book2 = new ExcelJS.Workbook();
    await book2.xlsx.load(sentNow);
    book2.worksheets[0]!.getCell(2, book2.worksheets[0]!.columnCount).value = 'JSW says hello'; // row 2 (row 1 is the title row of an added column)
    const sent2 = Buffer.from(await book2.xlsx.writeBuffer());
    const parsed2 = await parseReturnedExcel(sent2.buffer.slice(sent2.byteOffset, sent2.byteOffset + sent2.byteLength) as ArrayBuffer);
    const adminOnly = (await ok(admin(`/api/admin/vendor-workbooks/${wb.id}/returned-excel`, 'POST', { ...parsed2, apply: true }))).report;
    expect(adminOnly).toMatchObject({ lockedChanged: 0, answersImported: 1 });
    const doc3 = (await ok(admin(`/api/admin/vendor-workbooks/${wb.id}/sheets/${m.sheetId}/document`))).document;
    const jswIdx = (doc3.columns as any[]).findIndex((c) => c.adminReview);
    expect(doc3.cells.find((c: any) => c.r === 1 && c.c === jswIdx)?.v).toBe('JSW says hello');
  });
});

describe('the date a vendor wrote in the comment column header', () => {
  it('is read only in dd-mm-yy (or dd-mm-yyyy, with an optional time); anything else is left for the Admin to enter', async () => {
    const { findFilledOn } = await import('../server/services/returned-excel.js');
    expect(findFilledOn(['Vendor comment\ndt: 08-12-26']).at).toBe('2026-12-08T12:00:00+05:30');
    expect(findFilledOn(['Vendor comment\ndt: 08-12-2026 15:26:07']).at).toBe('2026-12-08T15:26:07+05:30');
    expect(findFilledOn(['Vendor comment\ndt: 08-12-26', 'Vendor comment\ndt: 09-12-26']).at).toBe('2026-12-09T12:00:00+05:30');
    for (const bad of ['Vendor comment\ndt: 2026-12-08', 'Vendor comment\ndt: 8 Dec', 'Vendor comment\ndt: 31-02-26', 'Vendor comment\ndt: 12-08-26x']) {
      const r = findFilledOn([bad]);
      expect(r.at).toBeNull();
      expect(r.note).toBeTruthy();
    }
    expect(findFilledOn(['Vendor comment\ndt:']).at).toBeNull(); // nothing typed
    expect(findFilledOn([]).note).toMatch(/did not write a date/);
  });
});

describe('vendor e-mails follow the allotted people', () => {
  it('goes to the allotted users only, and falls back to the vendor contact when nobody is allotted', async () => {
    const { workbookRecipients } = await import('../server/services/recipients.js');
    const [wb] = await db.select().from(s.vendorWorkbooks).limit(1);
    const members = await db.select({ u: s.vendorMembers.userId }).from(s.vendorMembers).where(eq(s.vendorMembers.vendorId, wb!.vendorId));
    expect(members.length).toBeGreaterThan(0);
    const emails = await db.select({ email: s.users.email }).from(s.vendorWorkbookUsers).innerJoin(s.users, eq(s.users.id, s.vendorWorkbookUsers.userId)).where(eq(s.vendorWorkbookUsers.vendorWorkbookId, wb!.id));
    expect((await workbookRecipients(db, wb!.id, 'contact@vendor.test')).sort()).toEqual(emails.map((e) => e.email).sort());
    await db.delete(s.vendorWorkbookUsers).where(eq(s.vendorWorkbookUsers.vendorWorkbookId, wb!.id));
    expect(await workbookRecipients(db, wb!.id, 'contact@vendor.test')).toEqual(['contact@vendor.test']);
    expect(await workbookRecipients(db, wb!.id, null)).toEqual([]);
  });
});
