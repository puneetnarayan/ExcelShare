import { sql } from 'drizzle-orm';
import type { DailyUsageReport } from '../../shared/usage-periods.js';
import type { Database } from '../db/client.js';

// Kept apart from usage.ts: that file is part of the document fingerprint, and a change there makes every browser read its worksheets again.
/** One short line per day (India time) since counting began: the Network graph page adds them up per day, week or month. */
export async function dailyUsageReport(db: Database, now: Date = new Date()): Promise<DailyUsageReport> {
  const today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10); // India is 5 h 30 min ahead of UTC all year
  try {
    const rows = ((
      await db.execute(sql`
        select to_char(bucket at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day,
               coalesce(sum(db_bytes) filter (where actor <> 'vendor'), 0)::bigint as admin,
               coalesce(sum(db_bytes) filter (where actor = 'vendor'), 0)::bigint as vendor,
               sum(calls)::int as calls
          from network_usage
         group by 1
         order by 1`)
    ) as unknown as { rows: Record<string, unknown>[] }).rows;
    return { measuring: true, today, days: rows.map((r) => ({ day: String(r.day), adminBytes: Number(r.admin), vendorBytes: Number(r.vendor), calls: Number(r.calls) })) };
  } catch {
    return { measuring: false, today, days: [] };
  }
}
