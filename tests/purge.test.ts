import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { ADMIN_PASSWORD, createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let basics: Awaited<ReturnType<typeof seedBasics>>;
let graph: Awaited<ReturnType<typeof seedWorkbookGraph>>;
let cookie: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(method: string, path: string, body?: unknown) {
  const headers = new Headers({ host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', cookie });
  if (body !== undefined) headers.set('content-type', 'application/json');
  const hit = resolveRoute(new URL(ORIGIN + path).pathname)!;
  const res = await hit.route.handle(new Request(ORIGIN + path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), openDb, hit.params);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
const count = async (table: string) => Number(((await db.execute(sql.raw(`select count(*)::int as n from ${table}`))) as any).rows[0].n);

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  basics = await seedBasics(db);
  graph = await seedWorkbookGraph(db, [basics.abb.id, basics.siemens.id]);
  await db.update(s.vendors).set({ departmentId: graph.dept.id });
  const h = resolveRoute('/api/auth/login')!;
  const res = await h.route.handle(new Request(`${ORIGIN}/api/auth/login`, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.test', password: ADMIN_PASSWORD }) }), openDb, h.params);
  cookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  // Vendor data and history for the first vendor workbook.
  const wb = graph.workbooks[0]!;
  const [vs] = await db.insert(s.vendorSheets).values({ vendorWorkbookId: wb.id, masterWorkbookId: graph.master.id, masterSheetId: graph.sheet.id }).returning();
  await db.insert(s.vendorResponses).values({ vendorSheetId: vs!.id, masterSheetId: graph.sheet.id, masterRowId: graph.row.id, masterColumnId: graph.col.id, value: '42', updatedBy: basics.abbUser.id });
  await db.insert(s.cellChangeHistory).values({ scope: 'VENDOR', masterWorkbookId: graph.master.id, vendorWorkbookId: wb.id, sheetId: graph.sheet.id, rowId: graph.row.id, columnId: graph.col.id, newValue: '42', changedBy: basics.abbUser.id, changedByRole: 'VENDOR_MEMBER' });
  await db.insert(s.activityLogs).values({ action: 'x', entityType: 'vendor_workbook', entityId: wb.id, vendorWorkbookId: wb.id, masterWorkbookId: graph.master.id });
});
afterAll(() => t.close());

describe('permanent delete', () => {
  it('refuses to delete anything that is not archived', async () => {
    const r = await call('DELETE', `/api/admin/master-workbooks/${graph.master.id}`, { confirm: graph.master.code });
    expect(r.status).toBe(409);
    expect(await count('master_workbooks')).toBe(1);
  });

  it('needs the code typed to confirm', async () => {
    await db.update(s.masterWorkbooks).set({ status: 'ARCHIVED', archivedAt: new Date() }).where(eq(s.masterWorkbooks.id, graph.master.id));
    const r = await call('DELETE', `/api/admin/master-workbooks/${graph.master.id}`, { confirm: 'wrong' });
    expect(r.status).toBe(422);
    expect(await count('master_workbooks')).toBe(1);
  });

  it('removes an archived workbook with every vendor copy, response, assignment and history row, and records who did it', async () => {
    const r = await call('DELETE', `/api/admin/master-workbooks/${graph.master.id}`, { confirm: graph.master.code.toLowerCase() });
    expect(r.status).toBe(200);
    for (const table of ['master_workbooks', 'master_sheets', 'master_rows', 'master_columns', 'vendor_workbooks', 'vendor_assignments', 'vendor_sheets', 'vendor_responses', 'vendor_workbook_users', 'cell_change_history']) {
      expect(await count(table), table).toBe(0);
    }
    const logs = await db.select().from(s.activityLogs).where(eq(s.activityLogs.action, 'master_workbook.purged'));
    expect(logs).toHaveLength(1);
    expect(logs[0]!.entityId).toBe(graph.master.id);
    expect(await count('procurement_categories')).toBe(1);
  });

  it('the audit trail is still append-only outside a purge', async () => {
    await db.insert(s.activityLogs).values({ action: 'y', entityType: 'x' });
    await expect(db.delete(s.activityLogs).where(eq(s.activityLogs.action, 'y'))).rejects.toThrow();
  });

  it('removes an archived vendor, its users and sign-ins', async () => {
    expect((await call('DELETE', `/api/admin/vendors/${basics.abb.id}`, { confirm: 'ABB' })).status).toBe(409);
    await db.update(s.vendors).set({ status: 'ARCHIVED', archivedAt: new Date() }).where(eq(s.vendors.id, basics.abb.id));
    expect((await call('DELETE', `/api/admin/vendors/${basics.abb.id}`, { confirm: 'ABB' })).status).toBe(200);
    expect(await db.select().from(s.vendors).where(eq(s.vendors.id, basics.abb.id))).toHaveLength(0);
    expect(await db.select().from(s.users).where(eq(s.users.id, basics.abbUser.id))).toHaveLength(0);
    expect(await db.select().from(s.vendors).where(eq(s.vendors.id, basics.siemens.id))).toHaveLength(1);
  });

  it('removes only one archived user, with whatever points at it, and leaves the vendor', async () => {
    const [u] = await db.insert(s.users).values({ email: 'solo@siemens.test', passwordHash: 'x', displayName: 'Solo', role: 'VENDOR_MEMBER', isActive: true }).returning();
    await db.insert(s.vendorMembers).values({ userId: u!.id, vendorId: basics.siemens.id });
    await db.insert(s.activityLogs).values({ action: 'z', entityType: 'x', actorUserId: u!.id });
    expect((await call('DELETE', `/api/admin/users/${u!.id}`, { confirm: 'solo@siemens.test' })).status).toBe(409);
    await db.update(s.users).set({ isActive: false }).where(eq(s.users.id, u!.id));
    const list = await call('GET', '/api/admin/archived-users');
    expect(list.body.users.map((x: { email: string }) => x.email)).toContain('solo@siemens.test');
    expect((await call('DELETE', `/api/admin/users/${u!.id}`, { confirm: 'wrong' })).status).toBe(422);
    expect((await call('DELETE', `/api/admin/users/${u!.id}`, { confirm: 'Solo@Siemens.test' })).status).toBe(200);
    expect(await db.select().from(s.users).where(eq(s.users.id, u!.id))).toHaveLength(0);
    expect(await db.select().from(s.activityLogs).where(eq(s.activityLogs.actorUserId, u!.id))).toHaveLength(0);
    expect(await db.select().from(s.vendors).where(eq(s.vendors.id, basics.siemens.id))).toHaveLength(1);
  });

  it('removes an archived package together with its workbooks', async () => {
    const [cat] = await db.insert(s.procurementCategories).values({ departmentId: graph.dept.id, code: 'CCTV', name: 'CCTV', status: 'ARCHIVED', archivedAt: new Date() }).returning();
    await db.insert(s.masterWorkbooks).values({ categoryId: cat!.id, code: 'BHQ_CCTV_Master', name: 'BHQ CCTV Master' });
    expect(await count('master_workbooks')).toBe(1);
    expect((await call('DELETE', `/api/admin/categories/${cat!.id}`, { confirm: 'cctv' })).status).toBe(200);
    expect(await count('procurement_categories')).toBe(1);
    expect(await count('master_workbooks')).toBe(0);
  });
});
