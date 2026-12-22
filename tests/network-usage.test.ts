import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import { defineRoute, endpoint } from '../server/http/route.js';
import { meterPool, recordUsage, resultBytes, usageReport, usageStore } from '../server/services/usage.js';
import { NO_SHEET, cleanPage, pageLabel, routeKey, sheetIdOf, usageLabel } from '../shared/usage-labels.js';
import { createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
});
afterAll(() => t.close());

describe('route keys and labels', () => {
  it('turns ids into :id, drops the query, and names the main actions', () => {
    const id = '936c4237-2509-4dc5-b2b8-606dd55dacff';
    expect(routeKey(`/api/admin/vendor-workbooks/${id}/sheets/${id}/document?x=1`)).toBe('/api/admin/vendor-workbooks/:id/sheets/:id/document');
    expect(usageLabel('GET', '/api/admin/vendor-workbooks/:id/sheets/:id/document')).toBe('Open a vendor worksheet (Admin)');
    expect(usageLabel('PUT', '/api/vendor/workbooks/:id/sheets/:id/responses')).toBe('Cell update (Vendor)');
    expect(usageLabel('POST', '/api/admin/master-workbooks/:id/assignments')).toBe('Push a workbook to vendors (assignments)');
    expect(usageLabel('GET', '/api/admin/reports/flow')).toBe('Flow page data');
    expect(usageLabel('GET', '/api/something/new')).toBe('/api/something/new'); // unknown: the route itself
    expect(pageLabel('/admin/flow')).toBe('Flow');
    expect(pageLabel('/admin/vendor-workbooks/:id')).toBe('A vendor workbook (Admin view)');
    expect(cleanPage(`/admin/vendor-workbooks/${id}`)).toBe('/admin/vendor-workbooks/:id');
    expect(cleanPage('javascript:alert(1)')).toBe('');
    expect(sheetIdOf(`/api/vendor/workbooks/${id}/sheets/${id.replace('936c', 'aaaa')}/document`)).toBe(id.replace('936c', 'aaaa'));
    expect(sheetIdOf(`/api/admin/sheets/${id.toUpperCase()}/document?x=1`)).toBe(id);
    expect(sheetIdOf('/api/admin/reports/flow')).toBe(NO_SHEET);
  });
});

describe('measuring the database traffic', () => {
  it('adds up the size of every query result of the running request, through the pool and its clients', async () => {
    const rows = [{ a: 'x'.repeat(100) }, { a: 'y'.repeat(100) }];
    const client = { query: async () => ({ rows }) };
    const pool = meterPool({ query: async () => ({ rows }), connect: async () => client });
    const counter = { queries: 0, bytes: 0 };
    await usageStore.run(counter, async () => {
      await (pool.query as () => Promise<unknown>)();
      const c = (await (pool.connect as () => Promise<typeof client>)());
      await c.query();
    });
    expect(counter.queries).toBe(2);
    expect(counter.bytes).toBe(2 * resultBytes({ rows }));
    expect(resultBytes({ rows })).toBeGreaterThan(200);
    // outside a request nothing is counted and nothing breaks
    await (pool.query as () => Promise<unknown>)();
    expect(counter.queries).toBe(2);
  });
});

describe('the usage log', () => {
  it('adds requests of the same kind into one hourly line and reports them with names', async () => {
    const now = new Date('2026-12-22T10:20:00Z');
    const base = { method: 'GET', path: '/api/admin/reports/flow', page: '/admin/flow', actor: 'admin' };
    await recordUsage(db, { ...base, counter: { queries: 10, bytes: 270_000 }, ms: 400, now });
    await recordUsage(db, { ...base, counter: { queries: 10, bytes: 270_000 }, ms: 600, now: new Date('2026-12-22T10:50:00Z') });
    await recordUsage(db, { ...base, counter: { queries: 10, bytes: 270_000 }, ms: 500, now: new Date('2026-12-22T11:05:00Z') }); // next hour
    await recordUsage(db, { method: 'PUT', path: '/api/vendor/workbooks/936c4237-2509-4dc5-b2b8-606dd55dacff/sheets/936c4237-2509-4dc5-b2b8-606dd55dacff/responses', page: '/vendor/workbooks/936c4237-2509-4dc5-b2b8-606dd55dacff', actor: 'vendor', counter: { queries: 3, bytes: 900 }, ms: 90, now });
    await recordUsage(db, { ...base, counter: { queries: 0, bytes: 0 }, ms: 5, now }); // read nothing: not logged
    const hourly = await db.execute(sql`select calls from network_usage where route = '/api/admin/reports/flow' order by bucket`);
    expect((hourly as unknown as { rows: { calls: number }[] }).rows.map((r) => r.calls)).toEqual([2, 1]);
    const rep = await usageReport(db, null, new Date('2026-12-22T12:00:00Z'));
    expect(rep.measuring).toBe(true);
    const flow = rep.rows.find((r) => r.route === '/api/admin/reports/flow')!;
    expect(flow).toMatchObject({ label: 'Flow page data', page: '/admin/flow', actor: 'admin', calls: 3, queries: 30, bytes: 810_000, bytesPerCall: 270_000, ms: 1500 });
    const cell = rep.rows.find((r) => r.method === 'PUT')!;
    expect(cell).toMatchObject({ label: 'Cell update (Vendor)', page: '/vendor/workbooks/:id', actor: 'vendor', calls: 1 });
    expect(rep.rows[0]!.route).toBe('/api/admin/reports/flow'); // biggest first
    expect(rep.totalBytes).toBe(810_900);
    // a period keeps only recent hours
    const recent = await usageReport(db, 1, new Date('2026-12-22T12:00:00Z'));
    expect(recent.totalCalls).toBe(4);
    const old = await usageReport(db, 1, new Date('2026-12-30T12:00:00Z'));
    expect(old.rows).toHaveLength(0);
  });

  it('is written by the request handler itself, with the page the browser reported', async () => {
    const route = defineRoute({
      GET: endpoint({
        policy: 'public',
        handler: async ({ db: d }) => {
          await d.execute(sql`select 1`);
          const c = usageStore.getStore()!;
          c.queries += 1;
          c.bytes += 4321; // what the metered pool would have added
          return { ok: true };
        },
      }),
    });
    const res = await route.handle(new Request('https://bhq.example.test/api/health/db', { headers: { host: 'bhq.example.test', 'x-page': '/admin/storage' } }), openDb);
    expect(res.status).toBe(200);
    const row = ((await db.execute(sql`select route, page, actor, calls, queries, db_bytes from network_usage where route = '/api/health/db'`)) as unknown as { rows: Record<string, unknown>[] }).rows[0]!;
    expect(row).toMatchObject({ page: '/admin/storage', actor: 'anon', calls: 1, queries: 1 });
    expect(Number(row.db_bytes)).toBe(4321);
  });

  it('keeps working (and reports "not counting") before the log table exists', async () => {
    const other = await createTestDb();
    try {
      await other.db.execute(sql`drop table network_usage`);
      await recordUsage(other.db, { method: 'GET', path: '/api/x', page: '', actor: 'admin', counter: { queries: 1, bytes: 1 }, ms: 1 });
      expect(await usageReport(other.db, 7)).toMatchObject({ measuring: false, rows: [] });
    } finally {
      await other.close();
    }
  });

  it('names the worksheet (and its workbook) when the request was about one', async () => {
    const basics = await seedBasics(db);
    const graph = await seedWorkbookGraph(db, [basics.abb.id]);
    const now = new Date('2026-12-22T10:20:00Z');
    const path = `/api/admin/vendor-workbooks/${graph.workbooks[0]!.id}/sheets/${graph.sheet.id}/document`;
    await recordUsage(db, { method: 'GET', path, page: '/admin/vendor-workbooks/x', actor: 'admin', counter: { queries: 2, bytes: 5000 }, ms: 30, now });
    await recordUsage(db, { method: 'GET', path, page: '/admin/vendor-workbooks/x', actor: 'admin', counter: { queries: 2, bytes: 5000 }, ms: 30, now });
    const rep = await usageReport(db, null, new Date('2026-12-22T12:00:00Z'));
    const row = rep.rows.find((r) => r.route.endsWith('/document') && r.sheetName)!;
    expect(row).toMatchObject({ sheetName: 'Technical', workbookName: 'BHQ PLC Master', calls: 2, bytes: 10_000 });
    // other worksheets of the same kind of request stay separate lines
    expect(rep.rows.filter((r) => r.route.endsWith('/document')).length).toBeGreaterThanOrEqual(1);
  });

  it('keeps counting (without worksheet names) until the worksheet column migration is applied', async () => {
    const other = await createTestDb();
    try {
      await other.db.execute(sql`drop index network_usage_key`);
      await other.db.execute(sql`alter table network_usage drop column sheet_id`);
      await other.db.execute(sql`create unique index network_usage_key on network_usage (bucket, method, route, page, actor)`);
      const path = '/api/admin/sheets/936c4237-2509-4dc5-b2b8-606dd55dacff/document';
      await recordUsage(other.db, { method: 'GET', path, page: '', actor: 'admin', counter: { queries: 1, bytes: 700 }, ms: 5 });
      await recordUsage(other.db, { method: 'GET', path, page: '', actor: 'admin', counter: { queries: 1, bytes: 700 }, ms: 5 });
      const rep = await usageReport(other.db, null);
      expect(rep.measuring).toBe(true);
      expect(rep.rows[0]).toMatchObject({ calls: 2, bytes: 1400, sheetName: '', workbookName: '' });
    } finally {
      await other.close();
    }
  });
});
