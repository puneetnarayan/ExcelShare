import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

/**
 * The deployed code can be newer than the database (migrations are applied by a separate, guarded workflow). The pages that
 * only READ must keep working then, leaving the not-yet-migrated data out, instead of failing with "migration required".
 */
const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let graph: Awaited<ReturnType<typeof seedWorkbookGraph>>;
let adminCookie: string;
let abbCookie: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(path: string, cookie?: string) {
  const headers = new Headers({ host: 'bhq.example.test', 'x-forwarded-proto': 'https' });
  if (cookie) headers.set('cookie', cookie);
  const hit = resolveRoute(new URL(ORIGIN + path).pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  const res = await hit.route.handle(new Request(ORIGIN + path, { headers }), openDb, hit.params);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
async function login(email: string, password: string) {
  const h = resolveRoute('/api/auth/login')!;
  const res = await h.route.handle(new Request(`${ORIGIN}/api/auth/login`, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }), openDb, h.params);
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  const basics = await seedBasics(db);
  graph = await seedWorkbookGraph(db, [basics.abb.id]);
  await db.insert(s.vendorSheets).values({ vendorWorkbookId: graph.workbooks[0]!.id, masterWorkbookId: graph.master.id, masterSheetId: graph.sheet.id });
  adminCookie = await login('admin@example.test', ADMIN_PASSWORD);
  abbCookie = await login('user@abb.example.test', VENDOR_PASSWORD);
  // The state of the shared Preview database: migrations 0006 (cc_emails) and 0008 (change_colour) not applied.
  await db.execute(sql`alter table vendor_assignments drop column cc_emails, drop column change_colour`);
});
afterAll(() => t.close());

describe('read-only pages before migrations 0006 and 0008', () => {
  it('Package connections still opens', async () => {
    const r = await call('/api/admin/reports/connections', adminCookie);
    expect(r.status).toBe(200);
    expect(r.body.assignments[0].ccEmails).toEqual([]);
  });
  it("a master workbook's assignments list still opens", async () => {
    const r = await call(`/api/admin/master-workbooks/${graph.master.id}/assignments`, adminCookie);
    expect(r.status).toBe(200);
    expect(r.body.assignments?.[0]?.ccEmails ?? r.body.overview?.assignments?.[0]?.ccEmails ?? []).toEqual([]);
  });
  it('the vendor workbook sheet still opens (default change colour)', async () => {
    const r = await call(`/api/vendor/workbooks/${graph.workbooks[0]!.id}/sheets/${graph.sheet.id}/document`, abbCookie);
    expect(r.status).toBe(200);
  });
  it('search still works without Cc lists', async () => {
    const r = await call('/api/admin/search?q=abb', adminCookie);
    expect(r.status).toBe(200);
    expect(r.body.hits.length).toBeGreaterThan(0);
  });
  it('the other report pages open', async () => {
    for (const p of ['/api/admin/reports/storage', '/api/admin/reports/transfer', '/api/admin/reports/network-usage', '/api/admin/reports/network-events', '/api/admin/reports/network-events?daily=1', '/api/admin/reports/idle', '/api/admin/activity', '/api/admin/comparison', '/api/admin/vendors', '/api/admin/categories', '/api/admin/master-workbooks', '/api/admin/dashboard']) {
      const r = await call(p, adminCookie);
      expect(r.status, p).toBe(200);
    }
  });
});
