import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { purgeDepartment } from '../server/services/department-delete.js';
import { freeCode, withLinked } from '../shared/schemas/department-delete.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let basics: Awaited<ReturnType<typeof seedBasics>>;
let graph: Awaited<ReturnType<typeof seedWorkbookGraph>>;
let cookie: string;
let storesId: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(method: string, path: string, body?: unknown, as = cookie, dept?: string) {
  const headers = new Headers({ host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', cookie: as, ...(dept ? { 'x-department-id': dept } : {}) });
  if (body !== undefined) headers.set('content-type', 'application/json');
  const hit = resolveRoute(new URL(ORIGIN + path).pathname)!;
  const res = await hit.route.handle(new Request(ORIGIN + path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), openDb, hit.params);
  return { status: res.status, body: (await res.json().catch(() => null)) as any, cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '' };
}
const login = (email: string, password: string) => call('POST', '/api/auth/login', { email, password }, '');
const count = async (table: string) => Number(((await db.execute(sql.raw(`select count(*)::int as n from ${table}`))) as any).rows[0].n);
const assignment = async (vendorId: string) => (await db.select().from(s.vendorAssignments).where(eq(s.vendorAssignments.vendorId, vendorId)))[0]!;
const departmentsNow = async () => (await call('GET', '/api/admin/departments')).body.departments as any[];

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  basics = await seedBasics(db);
  graph = await seedWorkbookGraph(db, [basics.abb.id, basics.siemens.id]);
  await db.update(s.vendors).set({ departmentId: graph.dept.id });
  cookie = (await login('admin@example.test', ADMIN_PASSWORD)).cookie;
  // Siemens was frozen by the Admin: it must still be frozen at the end.
  const a = await assignment(basics.siemens.id);
  expect((await call('PUT', `/api/admin/assignments/${a.id}/freeze`, { frozen: true })).status).toBe(200);
  const stores = await call('POST', '/api/admin/departments', { code: 'STORES', name: 'Stores', admin: { email: 'stores@example.test', displayName: 'Stores Admin' } });
  storesId = stores.body.department.id;
  // Stores already has an ABB and a PLC of its own.
  await call('POST', '/api/admin/vendors', { code: basics.abb.code, name: 'ABB of Stores' }, cookie, storesId);
  await call('POST', '/api/admin/categories', { code: 'PLC', name: 'PLC of Stores' }, cookie, storesId);
});
afterAll(() => t.close());

describe('helpers', () => {
  it('packages that share a vendor belong together', () => {
    const p = [{ id: 'a', vendorIds: ['1'] }, { id: 'b', vendorIds: ['1', '2'] }, { id: 'c', vendorIds: ['2'] }, { id: 'd', vendorIds: ['3'] }, { id: 'e', vendorIds: [] }];
    const r = withLinked(p, ['c'], []);
    expect([...r.packageIds].sort()).toEqual(['a', 'b', 'c']);
    expect([...r.vendorIds].sort()).toEqual(['1', '2']);
    expect([...withLinked(p, ['e'], ['3']).packageIds].sort()).toEqual(['d', 'e']);
  });
  it('a used code gets a number and stays within 32 characters', () => {
    const taken = new Set(['abb', 'abb_2']);
    expect(freeCode('ABB', taken)).toBe('ABB_3');
    expect(freeCode('abb', taken)).toBe('abb_4');
    expect(freeCode('X'.repeat(32), new Set(['x'.repeat(32)]))).toHaveLength(32);
  });
});

describe('delete a department and keep what is connected', () => {
  it('only the super administrator can', async () => {
    await db.update(s.users).set({ mustChangePassword: false });
    const abb = (await login('user@abb.example.test', VENDOR_PASSWORD)).cookie;
    for (const who of [abb, '']) expect([401, 403]).toContain((await call('POST', `/api/admin/departments/${graph.dept.id}/delete`, { mode: 'keep' }, who)).status);
  });
  it('the department goes; everything waits under "No department" and vendors can only read', async () => {
    const before = [await count('master_workbooks'), await count('vendor_workbooks'), await count('vendors')];
    const r = await call('POST', `/api/admin/departments/${graph.dept.id}/delete`, { mode: 'keep' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ packages: 1, workbooks: 1, vendors: 2, renamed: [] });
    expect([await count('master_workbooks'), await count('vendor_workbooks'), await count('vendors')]).toEqual(before);
    const list = await departmentsNow();
    expect(list.map((d) => d.code)).toEqual(['STORES', 'NO_DEPARTMENT']);
    const a = await assignment(basics.abb.id);
    expect(a.frozenAt).not.toBeNull();
    expect(a.frozenBy).toBeNull();
  });
  it('nothing can be added, assigned, unfrozen, renamed or deleted there', async () => {
    const none = (await departmentsNow()).find((d) => d.code === 'NO_DEPARTMENT').id as string;
    const a = await assignment(basics.abb.id);
    expect((await call('POST', '/api/admin/vendors', { code: 'NEWV', name: 'New vendor' }, cookie, none)).status).toBe(409);
    expect((await call('POST', '/api/admin/categories', { code: 'NEWP', name: 'New package' }, cookie, none)).status).toBe(409);
    expect((await call('PUT', `/api/admin/assignments/${a.id}/freeze`, { frozen: false })).status).toBe(409);
    expect((await call('PATCH', `/api/admin/departments/${none}`, { name: 'Other' })).status).toBe(409);
    expect((await call('POST', `/api/admin/departments/${none}/delete`, { mode: 'all' })).status).toBe(409);
    expect((await call('POST', `/api/admin/departments/${none}/admins`, { email: 'x@example.test', displayName: 'Xx Yy' })).status).toBe(409);
    expect((await call('POST', '/api/admin/departments', { code: 'NO_DEPARTMENT', name: 'Mine' })).status).toBe(409);
  });
  it('moving a package takes its vendors along, numbers used codes and lets the vendors edit again', async () => {
    const o = (await call('GET', '/api/admin/departments/orphans')).body;
    expect(o.packages).toHaveLength(1);
    expect(o.packages[0]).toMatchObject({ code: 'PLC', workbookCount: 1 });
    const r = await call('POST', '/api/admin/departments/orphans', { departmentId: storesId, packageIds: [o.packages[0].id], vendorIds: [], adminIds: [] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ packages: 1, vendors: 2 });
    expect(r.body.renamed).toEqual([{ from: 'PLC', to: 'PLC_2' }, { from: basics.abb.code, to: `${basics.abb.code}_2` }]);
    expect((await assignment(basics.abb.id)).frozenAt).toBeNull();
    expect((await assignment(basics.siemens.id)).frozenAt).not.toBeNull(); // frozen by the Admin: stays
    expect((await departmentsNow()).map((d) => d.code)).toEqual(['STORES']); // empty "No department" is hidden
  });
});

describe('delete a department with everything', () => {
  it('goes to Archived, signs its people out, and restoring brings them back', async () => {
    await db.update(s.vendors).set({ status: 'ARCHIVED', archivedAt: new Date('2026-01-01') }).where(eq(s.vendors.name, 'ABB of Stores'));
    expect((await call('POST', `/api/admin/departments/${storesId}/delete`, { mode: 'all' })).status).toBe(200);
    expect((await departmentsNow())[0].status).toBe('ARCHIVED');
    expect((await login('user@abb.example.test', VENDOR_PASSWORD)).status).toBe(401);
    expect((await call('PATCH', `/api/admin/departments/${storesId}`, { status: 'ACTIVE' })).status).toBe(200);
    expect((await login('user@abb.example.test', VENDOR_PASSWORD)).status).toBe(200);
    const own = (await db.select().from(s.vendors).where(eq(s.vendors.name, 'ABB of Stores')))[0]!;
    expect(own.status).toBe('ARCHIVED'); // was archived on its own before
  });
  it('permanent delete needs Archived and the typed code, works in steps and leaves nothing behind', async () => {
    expect((await call('DELETE', `/api/admin/departments/${storesId}`, { confirm: 'STORES' })).status).toBe(409);
    await call('POST', `/api/admin/departments/${storesId}/delete`, { mode: 'all' });
    expect((await call('DELETE', `/api/admin/departments/${storesId}`, { confirm: 'wrong' })).status).toBe(422);
    const other = await call('POST', '/api/admin/departments', { code: 'KEEPME', name: 'Keep me' });
    await call('POST', '/api/admin/vendors', { code: 'STAYS', name: 'Stays' }, cookie, other.body.department.id);
    const actor = { id: basics.admin.id, role: 'ADMIN' } as any;
    const step = await purgeDepartment(db, storesId, 'STORES', actor, {} as any, 0);
    expect(step).toMatchObject({ done: false, left: 5 });
    const r = await call('DELETE', `/api/admin/departments/${storesId}`, { confirm: 'stores' });
    expect(r.body).toMatchObject({ done: true });
    for (const table of ['master_workbooks', 'vendor_workbooks', 'vendor_assignments', 'procurement_categories', 'vendor_members']) expect(await count(table), table).toBe(0);
    expect((await db.select().from(s.vendors)).map((v) => v.code)).toEqual(['STAYS']);
    expect((await db.select().from(s.users)).map((u) => u.email)).toEqual(['admin@example.test']);
    expect((await departmentsNow()).map((d) => d.code)).toEqual(['KEEPME']);
  });
  it('administrators kept without a department cannot sign in until they are moved and switched on', async () => {
    const d = await call('POST', '/api/admin/departments', { code: 'TEMP', name: 'Temp', admin: { email: 'temp@example.test', displayName: 'Temp Admin' } });
    const pw = d.body.admin.temporaryPassword as string;
    const id = d.body.admin.user.id as string;
    await call('POST', `/api/admin/departments/${d.body.department.id}/delete`, { mode: 'keep' });
    expect((await login('temp@example.test', pw)).status).toBe(401);
    expect((await call('PATCH', `/api/admin/department-admins/${id}`, { isActive: true })).status).toBe(409);
    const keep = (await departmentsNow()).find((x) => x.code === 'KEEPME').id;
    await call('POST', '/api/admin/departments/orphans', { departmentId: keep, packageIds: [], vendorIds: [], adminIds: [id] });
    expect((await call('PATCH', `/api/admin/department-admins/${id}`, { isActive: true })).status).toBe(200);
    expect((await login('temp@example.test', pw)).body.user.department.code).toBe('KEEPME');
  });
});
