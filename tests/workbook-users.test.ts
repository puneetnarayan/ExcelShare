import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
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
let adminCookie: string;
let masterId: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(method: string, path: string, cookie: string, body?: unknown) {
  const headers = new Headers({ host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', cookie });
  if (body !== undefined) headers.set('content-type', 'application/json');
  const hit = resolveRoute(new URL(ORIGIN + path).pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  const res = await hit.route.handle(new Request(ORIGIN + path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), openDb, hit.params);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
async function login(email: string, password: string) {
  const h = resolveRoute('/api/auth/login')!;
  const res = await h.route.handle(new Request(`${ORIGIN}/api/auth/login`, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }), openDb, h.params);
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

let ravi: { id: string; cookie: string };
let neha: { id: string; cookie: string };
let wbId: string;
let assignmentId: string;

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  basics = await seedBasics(db);
  graph = await seedWorkbookGraph(db, []);
  masterId = graph.master.id;
  await db.update(s.vendors).set({ departmentId: graph.dept.id });
  adminCookie = await login('admin@example.test', ADMIN_PASSWORD);
  // Two more people at ABB: one Vendor admin (Ravi) and one member (Neha). seedBasics already has abbUser.
  for (const [email, name, role] of [['ravi@abb.example.test', 'Ravi', 'VENDOR_ADMIN'], ['neha@abb.example.test', 'Neha', 'VENDOR_MEMBER']] as const) {
    const r = await call('POST', `/api/admin/vendors/${basics.abb.id}/users`, adminCookie, { email, displayName: name, role, password: VENDOR_PASSWORD });
    expect(r.status).toBe(201);
    await db.update(s.users).set({ mustChangePassword: false }).where(eq(s.users.email, email));
  }
  const id = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
  ravi = { id: await id('ravi@abb.example.test'), cookie: await login('ravi@abb.example.test', VENDOR_PASSWORD) };
  neha = { id: await id('neha@abb.example.test'), cookie: await login('neha@abb.example.test', VENDOR_PASSWORD) };
});
afterAll(() => t.close());

describe('workbooks are allotted to individual e-mails', () => {
  it('lists every user of a vendor, with e-mail, so people can be picked one by one', async () => {
    const o = (await call('GET', `/api/admin/master-workbooks/${masterId}/assignments`, adminCookie)).body;
    const abb = o.vendors.find((v: any) => v.code === 'ABB');
    expect(abb.users.map((u: any) => u.email).sort()).toEqual(['neha@abb.example.test', 'ravi@abb.example.test', 'user@abb.example.test']);
    expect(abb.users[0]).toHaveProperty('displayName');
  });

  it('rejects a user who does not belong to a chosen vendor, and a deactivated user', async () => {
    const wrong = await call('POST', `/api/admin/master-workbooks/${masterId}/assignments`, adminCookie, { vendorIds: [basics.abb.id], userIds: [basics.siemensUser.id] });
    expect(wrong.status).toBe(422);
    await db.update(s.users).set({ isActive: false }).where(eq(s.users.id, basics.abbUser.id));
    const off = await call('POST', `/api/admin/master-workbooks/${masterId}/assignments`, adminCookie, { vendorIds: [basics.abb.id], userIds: [basics.abbUser.id] });
    expect(off.status).toBe(422);
    await db.update(s.users).set({ isActive: true }).where(eq(s.users.id, basics.abbUser.id));
  });

  it('allots to Ravi only: Neha and the generic ABB login see nothing and get 404', async () => {
    const r = await call('POST', `/api/admin/master-workbooks/${masterId}/assignments`, adminCookie, { vendorIds: [basics.abb.id], userIds: [ravi.id] });
    expect(r.status).toBe(200);
    const row = r.body.assignments[0];
    wbId = row.vendorWorkbookId;
    assignmentId = row.assignmentId;
    expect(row.users.map((u: any) => u.email)).toEqual(['ravi@abb.example.test']);

    expect(((await call('GET', '/api/vendor/workbooks', ravi.cookie)).body.workbooks as any[]).map((w) => w.id)).toEqual([wbId]);
    expect((await call('GET', '/api/vendor/workbooks', neha.cookie)).body.workbooks).toEqual([]);
    const generic = await login('user@abb.example.test', VENDOR_PASSWORD);
    expect((await call('GET', '/api/vendor/workbooks', generic)).body.workbooks).toEqual([]);

    const sheetPath = `/api/vendor/workbooks/${wbId}`;
    expect((await call('GET', sheetPath, ravi.cookie)).status).toBe(200);
    expect((await call('GET', sheetPath, neha.cookie)).status).toBe(404);
    expect((await call('GET', `${sheetPath}/sheets/${graph.sheet.id}/document`, neha.cookie)).status).toBe(404);
    expect((await call('PUT', `${sheetPath}/sheets/${graph.sheet.id}/responses`, neha.cookie, { edits: [{ rowId: graph.row.id, columnId: graph.col.id, value: '5', expectedVersion: 0 }] })).status).toBe(404);
    expect((await call('POST', `${sheetPath}/submit`, neha.cookie, {})).status).toBe(404);
  });

  it('the Admin still opens every workbook, and the Vendor admin role gets no extra reach', async () => {
    expect((await call('GET', `/api/admin/vendor-workbooks/${wbId}`, adminCookie)).status).toBe(200);
    // A second package: Ravi (Vendor admin) is not allotted, so he cannot see it even though he is at the same vendor.
    const [cat2] = await db.insert(s.procurementCategories).values({ departmentId: graph.dept.id, code: 'CCTV', name: 'CCTV' }).returning();
    const [m2] = await db.insert(s.masterWorkbooks).values({ categoryId: cat2!.id, code: 'BHQ_CCTV_Master', name: 'CCTV Master' }).returning();
    const [sh2] = await db.insert(s.masterSheets).values({ masterWorkbookId: m2!.id, name: 'Technical', position: 1, introducedVersion: 1 }).returning();
    void sh2;
    const r = await call('POST', `/api/admin/master-workbooks/${m2!.id}/assignments`, adminCookie, { vendorIds: [basics.abb.id], userIds: [neha.id] });
    expect(r.status).toBe(200);
    const wb2 = r.body.assignments[0].vendorWorkbookId;
    expect(((await call('GET', '/api/vendor/workbooks', neha.cookie)).body.workbooks as any[]).map((w) => w.id)).toEqual([wb2]);
    expect(((await call('GET', '/api/vendor/workbooks', ravi.cookie)).body.workbooks as any[]).map((w) => w.id)).toEqual([wbId]);
    expect((await call('GET', `/api/vendor/workbooks/${wb2}`, ravi.cookie)).status).toBe(404);
  });

  it('can add a person later without creating anything new, and removes access with the users endpoint', async () => {
    const before = (await db.select().from(s.vendorWorkbooks)).length;
    const add = await call('POST', `/api/admin/master-workbooks/${masterId}/assignments`, adminCookie, { vendorIds: [basics.abb.id], userIds: [neha.id] });
    expect(add.body.results[0].outcome).toBe('unchanged');
    expect((await db.select().from(s.vendorWorkbooks)).length).toBe(before);
    expect(add.body.assignments.find((a: any) => a.vendorWorkbookId === wbId).users.map((u: any) => u.email).sort()).toEqual(['neha@abb.example.test', 'ravi@abb.example.test']);
    expect((await call('GET', `/api/vendor/workbooks/${wbId}`, neha.cookie)).status).toBe(200);

    const put = await call('PUT', `/api/admin/assignments/${assignmentId}/users`, adminCookie, { userIds: [neha.id] });
    expect(put.status).toBe(200);
    expect(put.body.users.map((u: any) => u.email)).toEqual(['neha@abb.example.test']);
    expect((await call('GET', `/api/vendor/workbooks/${wbId}`, ravi.cookie)).status).toBe(404);
    expect((await call('GET', `/api/vendor/workbooks/${wbId}`, neha.cookie)).status).toBe(200);

    const none = await call('PUT', `/api/admin/assignments/${assignmentId}/users`, adminCookie, { userIds: [] });
    expect(none.body.users).toEqual([]);
    expect((await call('GET', `/api/vendor/workbooks/${wbId}`, neha.cookie)).status).toBe(404);
  });

  it('removing the last person un-assigns the vendor: gone from the list and from Flow, data kept, and it can be assigned again', async () => {
    const list = async () => (await call('GET', `/api/admin/master-workbooks/${masterId}/assignments`, adminCookie)).body;
    const flow = async () => (await call('GET', '/api/admin/reports/flow', adminCookie)).body.files.find((f: any) => f.assignmentId === assignmentId);
    const put = (userIds: string[]) => call('PUT', `/api/admin/assignments/${assignmentId}/users`, adminCookie, { userIds });

    expect((await put([neha.id])).body.assignmentStatus).toBe('ACTIVE');
    expect((await list()).assignments.map((a: any) => a.assignmentId)).toContain(assignmentId);
    expect((await flow()).assignmentStatus).toBe('ACTIVE');

    expect((await put([])).body.assignmentStatus).toBe('REVOKED');
    const off = await list();
    expect(off.assignments.map((a: any) => a.assignmentId)).not.toContain(assignmentId);
    expect(off.vendors.find((v: any) => v.code === 'ABB').assigned).toBe(false);
    expect((await flow()).assignmentStatus).toBe('REVOKED'); // the Flow page shows ACTIVE ones only
    expect(await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.id, wbId))).toHaveLength(1);

    // Removed with the vendor's bin while Ravi still had access, then assigned to Neha only: Ravi does not come back.
    await put([ravi.id]);
    expect((await call('DELETE', `/api/admin/assignments/${assignmentId}`, adminCookie, {})).status).toBe(200);
    const again = await call('POST', `/api/admin/master-workbooks/${masterId}/assignments`, adminCookie, { vendorIds: [basics.abb.id], userIds: [neha.id] });
    expect(again.body.results[0].outcome).toBe('reactivated');
    expect(again.body.assignments.find((a: any) => a.assignmentId === assignmentId).users.map((u: any) => u.email)).toEqual(['neha@abb.example.test']);
    expect((await call('GET', `/api/vendor/workbooks/${wbId}`, neha.cookie)).status).toBe(200);
    expect((await call('GET', `/api/vendor/workbooks/${wbId}`, ravi.cookie)).status).toBe(404);
  });

  it('only an Admin can change access, only for the vendor’s own users, and it is audited', async () => {
    expect((await call('PUT', `/api/admin/assignments/${assignmentId}/users`, ravi.cookie, { userIds: [ravi.id] })).status).toBe(403);
    expect((await call('PUT', `/api/admin/assignments/${assignmentId}/users`, adminCookie, { userIds: [basics.siemensUser.id] })).status).toBe(422);
    const log = await db.select().from(s.activityLogs).where(and(eq(s.activityLogs.vendorWorkbookId, wbId)));
    const actions = log.map((l) => l.action);
    expect(actions).toContain('assignment.users_granted');
    expect(actions).toContain('assignment.users_updated');
  });
});
