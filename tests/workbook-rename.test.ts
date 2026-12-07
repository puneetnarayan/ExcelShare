import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  basics = await seedBasics(db);
  graph = await seedWorkbookGraph(db, [basics.abb.id]);
  await db.update(s.vendors).set({ departmentId: graph.dept.id });
  const h = resolveRoute('/api/auth/login')!;
  const res = await h.route.handle(new Request(`${ORIGIN}/api/auth/login`, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.test', password: ADMIN_PASSWORD }) }), openDb, h.params);
  cookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
});
afterAll(() => t.close());

describe('renaming a master workbook', () => {
  it('shows the new name everywhere the connected vendors and the Admin read it', async () => {
    const r = await call('PATCH', `/api/admin/master-workbooks/${graph.master.id}`, { name: 'Renamed GTP file' });
    expect(r.status).toBe(200);
    const list = await call('GET', '/api/admin/master-workbooks');
    expect(list.body.workbooks[0].name).toBe('Renamed GTP file');
    const vendor = await call('GET', `/api/admin/vendors/${basics.abb.id}`);
    expect(vendor.body.workbooks.map((w: any) => w.masterName)).toContain('Renamed GTP file');
    const review = await call('GET', `/api/admin/vendor-workbooks/${graph.workbooks[0]!.id}`);
    expect(JSON.stringify(review.body)).toContain('Renamed GTP file');
  });
});
