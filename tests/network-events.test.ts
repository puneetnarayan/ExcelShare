import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db/client.js';
import { cleanId, networkEventsReport, recordUsage } from '../server/services/usage.js';
import { tabName, tabNumbers } from '../src/live/network-events.js';
import { createTestDb } from './helpers/test-db.js';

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
