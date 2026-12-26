import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db/client.js';
import { cleanId, networkEventsReport, recordUsage } from '../server/services/usage.js';
import { tabName, tabNumbers } from '../src/live/network-events.js';
import { createTestDb, seedBasics } from './helpers/test-db.js';

let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
});
afterAll(() => t.close());

const base = { method: 'GET', path: '/api/admin/dashboard', actor: 'admin', counter: { queries: 2, bytes: 2048 }, ms: 10 };

describe('per page view and per browser tab', () => {
  it('only keeps ids that look like ids', () => {
    expect(cleanId('3f2a9c1e-0b7d-4c55-9a43-2f1d8e7b6a10')).toBe('3f2a9c1e-0b7d-4c55-9a43-2f1d8e7b6a10');
    expect(cleanId('7')).toBe('7');
    expect(cleanId('<script>')).toBe('');
    expect(cleanId(null)).toBe('');
  });

  it('adds up each page view and each browser tab, and lists requests per tab', async () => {
    const at = (m: number) => new Date(Date.UTC(2026, 11, 22, 10, m));
    await recordUsage(db, { ...base, page: '/admin', tab: 'tab-a', view: '1', now: at(0) });
    await recordUsage(db, { ...base, page: '/admin', tab: 'tab-a', view: '1', counter: { queries: 1, bytes: 1024 }, now: at(1) });
    await recordUsage(db, { ...base, page: '/admin/flow', path: '/api/admin/reports/flow', tab: 'tab-a', view: '2', counter: { queries: 3, bytes: 10_240 }, now: at(2) });
    await recordUsage(db, { ...base, page: '/admin/storage', path: '/api/admin/reports/storage', tab: 'tab-b', view: '1', counter: { queries: 4, bytes: 5120 }, now: at(5) });
    await recordUsage(db, { ...base, page: '/admin', counter: { queries: 0, bytes: 0 }, tab: 'tab-b', view: '1', now: at(6) }); // read nothing: not logged
    const rep = await networkEventsReport(db, 7, new Date(Date.UTC(2026, 11, 23, 10, 0)));
    expect(rep.measuring).toBe(true);
    expect(rep.views.map((v) => [v.tabId, v.viewId, v.requests, v.bytes])).toEqual([
      ['tab-a', '1', 2, 3072],
      ['tab-a', '2', 1, 10_240],
      ['tab-b', '1', 1, 5120],
    ]);
    expect(rep.tabs.map((x) => [x.tabId, x.views, x.requests, x.bytes])).toEqual([
      ['tab-b', 1, 1, 5120],
      ['tab-a', 2, 3, 13_312],
    ]);
    expect(rep.totalBytes).toBe(18_432);
    expect(rep.totalRequests).toBe(4);
    const flow = rep.rows.find((r) => r.route === '/api/admin/reports/flow')!;
    expect(flow).toMatchObject({ tabId: 'tab-a', label: 'Flow page data', calls: 1, bytes: 10_240 });
    const numbers = tabNumbers(rep.tabs);
    expect(tabName(numbers, 'tab-a')).toBe('Tab 1'); // the older tab is Tab 1
    expect(tabName(numbers, 'tab-b')).toBe('Tab 2');
    expect(tabName(numbers, '')).toBe('Not identified');
  });

  it('names the file that was open: master, vendor workbook, comparison, and older lines through their worksheet', async () => {
    const own = await createTestDb();
    try {
      await seedBasics(own.db);
      const one = async (q: ReturnType<typeof sql>) => String((((await own.db.execute(q)) as unknown as { rows: { id: string }[] }).rows[0])!.id);
      const dept = await one(sql`insert into departments (code, name) values ('NETD', 'Net') returning id`);
      const cat = await one(sql`insert into procurement_categories (code, name, department_id) values ('NET', 'Net', ${dept}) returning id`);
      const master = await one(sql`insert into master_workbooks (name, code, category_id) values ('Price file', 'NET_1', ${cat}) returning id`);
      const sheet = await one(sql`insert into master_sheets (master_workbook_id, name, position, introduced_version) values (${master}, 'S1', 1, 1) returning id`);
      const now = new Date(Date.UTC(2026, 11, 22, 10, 0));
      const log = (view: string, page: string, path = '/api/admin/dashboard') => recordUsage(own.db, { ...base, page, path, tab: 't', view, now });
      await log('1', `/admin/workbooks/${master}`);
      await log('2', `/admin/compare/view?workbook=${master}&vendors=x`);
      await log('3', '/admin/flow', `/api/admin/sheets/${sheet}/document`);
      await log('4', `/admin/vendor-workbooks/${crypto.randomUUID()}`);
      await own.db.execute(sql`insert into network_usage_events (at, tab_id, view_id, page, method, route, sheet_id) values (${now.toISOString()}::timestamptz, 't', '5', '/admin/workbooks/:id', 'GET', '/x', ${sheet}), (${now.toISOString()}::timestamptz, 't', '6', '/admin/vendor-workbooks/:id', 'GET', '/x', ${sheet})`);
      const rep = await networkEventsReport(own.db, 7, now);
      const by = Object.fromEntries(rep.views.map((v) => [v.viewId, [v.page, v.workbookName]]));
      expect(by).toEqual({
        1: ['/admin/workbooks/:id', 'Price file'],
        2: ['/admin/compare/view', 'Price file'],
        3: ['/admin/flow', ''],
        4: ['/admin/vendor-workbooks/:id', ''], // a file that is no longer there
        5: ['/admin/workbooks/:id', 'Price file'],
        6: ['/admin/vendor-workbooks/:id', 'Price file (vendor not recorded)'],
      });
      expect(rep.rows.every((r) => !/[0-9a-f]{8}-/.test(r.page))).toBe(true);
    } finally {
      await own.close();
    }
  });

  it('leaves out lines older than the period and reports nothing (not an error) before migration 0021', async () => {
    const rep = await networkEventsReport(db, 1, new Date(Date.UTC(2026, 11, 29, 10, 0)));
    expect(rep.views).toEqual([]);
    const other = await createTestDb();
    try {
      await other.db.execute(sql`drop table network_usage_events`);
      await recordUsage(other.db, { ...base, page: '/admin', tab: 'x', view: '1' }); // still counts into the hourly log, without failing
      expect(await networkEventsReport(other.db, 7)).toMatchObject({ measuring: false, views: [], tabs: [], rows: [] });
    } finally {
      await other.close();
    }
  });
});
