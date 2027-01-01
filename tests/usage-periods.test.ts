import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db/client.js';
import { dailyUsageReport } from '../server/services/daily-usage.js';
import { recordUsage } from '../server/services/usage.js';
import { usageByPeriod } from '../shared/usage-periods.js';
import { createTestDb } from './helpers/test-db.js';

let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
});
afterAll(() => t.close());

const d = (day: string, adminBytes: number, vendorBytes = 0, calls = 1) => ({ day, adminBytes, vendorBytes, calls });

describe('usage per day, week and month', () => {
  const days = [d('2026-12-22', 10), d('2026-12-27', 20, 5), d('2026-12-28', 40), d('2027-01-01', 80, 1, 3)];

  it('shows every day, also one without traffic, and says that today is not over', () => {
    const r = usageByPeriod(days, '2027-01-01', 'day');
    expect(r).toHaveLength(11);
    expect(r[0]).toMatchObject({ label: '22-Dec-2026', short: '22-Dec', note: '', adminBytes: 10 });
    expect(r[1]).toMatchObject({ label: '23-Dec-2026', adminBytes: 0, calls: 0 });
    expect(r[10]).toMatchObject({ label: '01-Jan-2027', note: 'today, so far', adminBytes: 80, vendorBytes: 1, calls: 3 });
  });
  it('weeks run Monday to Sunday, also across the new year', () => {
    const r = usageByPeriod(days, '2027-01-01', 'week');
    expect(r.map((x) => [x.label, x.adminBytes, x.vendorBytes, x.note])).toEqual([
      ['21-Dec-2026 to 27-Dec-2026', 30, 5, 'counting began 22-Dec'],
      ['28-Dec-2026 to 03-Jan-2027', 120, 1, 'this week, so far'],
    ]);
  });
  it('months, with a whole month marked as complete', () => {
    const r = usageByPeriod(days, '2027-02-10', 'month');
    expect(r.map((x) => [x.label, x.adminBytes, x.note])).toEqual([['Dec-2026', 70, 'counting began 22-Dec'], ['Jan-2027', 80, ''], ['Feb-2027', 0, 'this month, so far']]);
    expect(usageByPeriod([], '2027-02-10', 'month')).toEqual([]);
  });
  it('reads one line per day in India time, Admin and vendors apart', async () => {
    const add = (now: string, actor: string, bytes: number) => recordUsage(db, { method: 'GET', path: '/api/admin/dashboard', page: '/admin', actor, counter: { queries: 1, bytes }, ms: 1, now: new Date(now) });
    await add('2026-12-31T17:10:00Z', 'admin', 100); // 22:40 in India
    await add('2026-12-31T19:10:00Z', 'admin', 200); // 00:40 on 1 January in India
    await add('2026-12-31T20:10:00Z', 'vendor', 7);
    expect(await dailyUsageReport(db, new Date('2026-12-31T21:00:00Z'))).toEqual({ measuring: true, today: '2027-01-01', days: [d('2026-12-31', 100), d('2027-01-01', 200, 7, 2)] });
  });
});
