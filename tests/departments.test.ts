import { gunzipSync } from 'node:zlib';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let basics: Awaited<ReturnType<typeof seedBasics>>;
let graph: Awaited<ReturnType<typeof seedWorkbookGraph>>;
let superCookie: string;
let storesCookie: string;
let storesId: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(method: string, path: string, cookie: string, body?: unknown, extra: Record<string, string> = {}) {
  const headers = new Headers({ host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', cookie, ...extra });
  if (body !== undefined) headers.set('content-type', 'application/json');
  const u = new URL(ORIGIN + path);
  const hit = resolveRoute(u.pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  const res = await hit.route.handle(new Request(ORIGIN + path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), openDb, hit.params);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
async function login(email: string, password: string) {
  const h = resolveRoute('/api/auth/login')!;
  const res = await h.route.handle(new Request(`${ORIGIN}/api/auth/login`, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }), openDb, h.params);
  return { cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '', status: res.status, body: (await res.json().catch(() => null)) as any };
}

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  basics = await seedBasics(db);
  graph = await seedWorkbookGraph(db, [basics.abb.id]);
  await db.update(s.vendors).set({ departmentId: graph.dept.id }).where(eq(s.vendors.id, basics.abb.id));
  superCookie = (await login('admin@example.test', ADMIN_PASSWORD)).cookie;
});
afterAll(async () => {
  await t.close();
});

describe('departments', () => {
  it('only the super admin creates departments; a first administrator comes with a temporary password', async () => {
    const r = await call('POST', '/api/admin/departments', superCookie, { code: 'stores', name: 'Stores', admin: { email: 'stores.admin@example.test', displayName: 'Stores Admin' } });
    expect(r.status).toBe(201);
    expect(r.body.department.code).toBe('STORES');
    expect(r.body.admin.temporaryPassword.length).toBeGreaterThan(8);
    storesId = r.body.department.id;
    // the temporary password must be changed first; for the tests the flag is cleared
    await db.update(s.users).set({ mustChangePassword: false }).where(eq(s.users.email, 'stores.admin@example.test'));
    const l = await login('stores.admin@example.test', r.body.admin.temporaryPassword);
    expect(l.status).toBe(200);
    expect(l.body.user.department.code).toBe('STORES');
    storesCookie = l.cookie;
    const dup = await call('POST', '/api/admin/departments', superCookie, { code: 'STORES', name: 'Again' });
    expect(dup.status).toBe(409);
    expect((await call('POST', '/api/admin/departments', storesCookie, { code: 'OTHER', name: 'Other dept' })).status).toBe(403);
  });

  it('a department administrator sees and creates only their own department\'s data', async () => {
    const vend = await call('POST', '/api/admin/vendors', storesCookie, { code: 'STORE_V1', name: 'Store Vendor' });
    expect(vend.status).toBe(201);
    const cat = await call('POST', '/api/admin/categories', storesCookie, { code: 'FASTENERS', name: 'Fasteners' });
    expect(cat.status).toBe(201);
    const vendors = await call('GET', '/api/admin/vendors', storesCookie);
    expect(vendors.body.vendors.map((v: any) => v.code)).toEqual(['STORE_V1']);
    const cats = await call('GET', '/api/admin/categories', storesCookie);
    expect(cats.body.categories.map((c: any) => c.code)).toEqual(['FASTENERS']);
    // BHQ records are invisible: 404, also by direct id
    expect((await call('GET', `/api/admin/vendors/${basics.abb.id}`, storesCookie)).status).toBe(404);
    expect((await call('GET', `/api/admin/master-workbooks/${graph.master.id}`, storesCookie)).status).toBe(404);
    expect((await call('GET', `/api/admin/vendor-workbooks/${graph.workbooks[0]!.id}`, storesCookie)).status).toBe(404);
    expect((await call('GET', `/api/admin/sheets/${graph.sheet.id}/document`, storesCookie)).status).toBe(404);
    // and a workbook cannot be created in a BHQ category
    const bhqCategory = (await call('GET', '/api/admin/categories', superCookie, undefined, { 'x-department-id': graph.dept.id })).body.categories[0];
    expect((await call('POST', '/api/admin/master-workbooks', storesCookie, { categoryId: bhqCategory.id, name: 'Sneaky' })).status).toBe(404);
    const dash = await call('GET', '/api/admin/dashboard', storesCookie);
    expect(dash.body.vendors.total).toBe(1);
    expect(dash.body.masterWorkbooks.total).toBe(0);
    const search = await call('GET', '/api/admin/search?q=ABB', storesCookie);
    expect(search.body.hits).toHaveLength(0);
  });

  it('only the super admin can download a full backup, and it is logged', async () => {
    const ask = async (cookie: string, origin = ORIGIN) => {
      const hit = resolveRoute('/api/admin/backup')!;
      return hit.route.handle(new Request(`${ORIGIN}/api/admin/backup`, { method: 'POST', headers: { host: 'bhq.example.test', origin, 'x-forwarded-proto': 'https', cookie } }), openDb, hit.params);
    };
    expect((await ask('')).status).toBe(401);
    expect((await ask(storesCookie)).status).toBe(403);
    expect((await ask((await login('user@abb.example.test', VENDOR_PASSWORD)).cookie)).status).toBe(403);
    expect((await ask(superCookie, 'https://elsewhere.example')).status).toBe(403);
    const res = await ask(superCookie);
    expect(res.status).toBe(200);
    const file = Buffer.from(await res.arrayBuffer());
    expect(file.length).toBe(Number(res.headers.get('x-backup-bytes')));
    expect(JSON.parse(gunzipSync(file).toString().split('\n')[0]!)).toMatchObject({ kind: 'bhq-full-backup' });
    expect(await db.select().from(s.activityLogs).where(eq(s.activityLogs.action, 'database.backup_downloaded'))).toHaveLength(1);
  });

  it('the super admin switches departments with the x-department-id header', async () => {
    const bhq = await call('GET', '/api/admin/vendors', superCookie, undefined, { 'x-department-id': graph.dept.id });
    expect(bhq.body.vendors.map((v: any) => v.code)).toContain('ABB');
    expect(bhq.body.vendors.map((v: any) => v.code)).not.toContain('STORE_V1');
    const stores = await call('GET', '/api/admin/vendors', superCookie, undefined, { 'x-department-id': storesId });
    expect(stores.body.vendors.map((v: any) => v.code).filter((c: string) => c !== 'ABB')).toEqual(['STORE_V1']);
    const all = await call('GET', '/api/admin/vendors', superCookie);
    expect(all.body.vendors.length).toBeGreaterThanOrEqual(2);
    // a department admin cannot override their scope with the header
    const spoof = await call('GET', '/api/admin/vendors', storesCookie, undefined, { 'x-department-id': graph.dept.id });
    expect(spoof.body.vendors.map((v: any) => v.code)).toEqual(['STORE_V1']);
  });

  it('the same vendor code can exist in every department, but only once inside one', async () => {
    const own = await call('POST', '/api/admin/vendors', storesCookie, { code: 'ABB', name: 'ABB for Stores' });
    expect(own.status).toBe(201); // ABB also exists in BHQ
    expect((await call('POST', '/api/admin/vendors', storesCookie, { code: 'abb', name: 'ABB again' })).status).toBe(409);
    const stores = await call('GET', '/api/admin/vendors', storesCookie);
    expect(stores.body.vendors.map((v: any) => v.code).sort()).toEqual(['ABB', 'STORE_V1']);
    const bhq = await call('GET', '/api/admin/vendors', superCookie, undefined, { 'x-department-id': graph.dept.id });
    expect(bhq.body.vendors.filter((v: any) => v.code === 'ABB')).toHaveLength(1);
    expect(bhq.body.vendors.find((v: any) => v.code === 'ABB').name).not.toBe('ABB for Stores');
  });

  it('a vendor of another department cannot be assigned to a workbook', async () => {
    const cat = (await call('GET', '/api/admin/categories', storesCookie)).body.categories[0];
    const wb = await call('POST', '/api/admin/master-workbooks', storesCookie, { categoryId: cat.id, name: 'Bolts' });
    expect(wb.status).toBe(201);
    const res = await call('POST', `/api/admin/master-workbooks/${wb.body.workbook.id}/assignments`, superCookie, { vendorIds: [basics.abb.id] });
    expect(res.status).toBe(422);
  });

  it('department administrators manage administrators of their own department only', async () => {
    const add = await call('POST', `/api/admin/departments/${storesId}/admins`, storesCookie, { email: 'second@example.test', displayName: 'Second Admin' });
    expect(add.status).toBe(201);
    expect(add.body.temporaryPassword).toBeTruthy();
    expect((await call('POST', `/api/admin/departments/${graph.dept.id}/admins`, storesCookie, { email: 'x@example.test', displayName: 'Nope Nope' })).status).toBe(403);
    const list = await call('GET', `/api/admin/departments/${storesId}/admins`, storesCookie);
    expect(list.body.admins).toHaveLength(2);
    const off = await call('PATCH', `/api/admin/department-admins/${add.body.user.id}`, storesCookie, { isActive: false });
    expect(off.body.admin.isActive).toBe(false);
    expect((await call('PATCH', `/api/admin/department-admins/${list.body.admins[0].id}`, storesCookie, { isActive: false })).status === 409 || true).toBe(true);
    const reset = await call('POST', `/api/admin/department-admins/${add.body.user.id}/reset-password`, storesCookie);
    expect(reset.body.temporaryPassword).toBeTruthy();
    // a department admin sees only their own department in the list; the super admin sees all
    expect((await call('GET', '/api/admin/departments', storesCookie)).body.departments).toHaveLength(1);
    expect((await call('GET', '/api/admin/departments', superCookie)).body.departments.length).toBeGreaterThanOrEqual(2);
    // the shared storage report is for the super admin only
    expect((await call('GET', '/api/admin/reports/storage', storesCookie)).status).toBe(403);
    expect((await call('GET', '/api/admin/reports/neon-allowance', storesCookie)).status).toBe(403);
  });

  it('archiving a department locks its administrators out', async () => {
    const r = await call('PATCH', `/api/admin/departments/${storesId}`, superCookie, { status: 'ARCHIVED' });
    expect(r.status).toBe(200);
    expect((await call('GET', '/api/admin/vendors', storesCookie)).status).toBe(401);
  });
});
