import { AsyncLocalStorage } from 'node:async_hooks';
import { sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { NO_SHEET, cleanPage, routeKey, sheetIdOf, usageLabel } from '../../shared/usage-labels.js';
import type { UsageReport, UsageRow } from '../../shared/schemas/reports.js';

/**
 * Counts what each request makes the database send to the app. The database handle is wrapped (see `meterPool`) so every query result is
 * measured; the numbers are added to the request that is running (found through AsyncLocalStorage) and written, per hour, by `recordUsage`.
 * The size is the app's own estimate of the result data, so it approximates (and does not equal) Neon's meter.
 */
export interface UsageCounter {
  queries: number;
  bytes: number;
}
const rowsOf = <T>(result: unknown): T[] => {
  const rows = (result as { rows?: T[] } | null)?.rows;
  return Array.isArray(rows) ? rows : [];
};
export const usageStore = new AsyncLocalStorage<UsageCounter>();

/** Approximate size of a query result as it travels from the database: the JSON size of its rows. */
export function resultBytes(result: unknown): number {
  const rows = (result as { rows?: unknown[] } | null)?.rows;
  if (!Array.isArray(rows) || rows.length === 0) return 0;
  try {
    return Buffer.byteLength(JSON.stringify(rows));
  } catch {
    return 0;
  }
}
const note = (result: unknown) => {
  const c = usageStore.getStore();
  if (!c) return;
  c.queries += 1;
  c.bytes += resultBytes(result);
};

type AnyFn = (...args: unknown[]) => unknown;
const measured = (target: { query: AnyFn }) => {
  const original = target.query.bind(target);
  target.query = (...args: unknown[]) => {
    const out = original(...args);
    if (out && typeof (out as Promise<unknown>).then === 'function') return (out as Promise<unknown>).then((r) => (note(r), r));
    return out;
  };
};
/** Makes a `pg`-style pool (and every client it hands out) report the size of each query result. Returns the same pool. */
export function meterPool<T extends { query: unknown; connect: unknown }>(pool: T): T {
  measured(pool as unknown as { query: AnyFn });
  const p = pool as unknown as { connect: AnyFn };
  const connect = p.connect.bind(pool);
  p.connect = (...args: unknown[]) => {
    const out = connect(...args);
    if (out && typeof (out as Promise<unknown>).then === 'function') {
      return (out as Promise<{ query: AnyFn }>).then((client) => {
        if (!(client as { __metered?: boolean }).__metered) {
          measured(client);
          (client as { __metered?: boolean }).__metered = true;
        }
        return client;
      });
    }
    return out;
  };
  return pool;
}

/** Adds this request to its hour's line. Best effort: a failure (for example before migration 0018) is ignored. */
export async function recordUsage(db: Database, input: { method: string; path: string; page: string | null; actor: string; counter: UsageCounter; ms: number; now?: Date }): Promise<void> {
  if (input.counter.queries === 0) return; // nothing was read from the database
  try {
    const at = input.now ?? new Date();
    const bucket = new Date(Math.floor(at.getTime() / 3_600_000) * 3_600_000);
    const route = routeKey(input.path);
    const args = { bucket: bucket.toISOString(), method: input.method, route, page: cleanPage(input.page), actor: input.actor, queries: input.counter.queries, bytes: Math.round(input.counter.bytes), ms: Math.round(input.ms), at: at.toISOString() };
    try {
      await db.execute(sql`
        insert into network_usage (bucket, method, route, page, actor, sheet_id, calls, queries, db_bytes, ms, last_at)
        values (${args.bucket}::timestamptz, ${args.method}, ${args.route}, ${args.page}, ${args.actor}, ${sheetIdOf(input.path)}::uuid, 1, ${args.queries}, ${args.bytes}, ${args.ms}, ${args.at}::timestamptz)
        on conflict (bucket, method, route, page, actor, sheet_id) do update
          set calls = network_usage.calls + 1, queries = network_usage.queries + excluded.queries, db_bytes = network_usage.db_bytes + excluded.db_bytes,
              ms = network_usage.ms + excluded.ms, last_at = excluded.last_at`);
    } catch {
      // Before migration 0019 (the worksheet column) the first shape of the table is still in place: keep counting without the worksheet.
      await db.execute(sql`
        insert into network_usage (bucket, method, route, page, actor, calls, queries, db_bytes, ms, last_at)
        values (${args.bucket}::timestamptz, ${args.method}, ${args.route}, ${args.page}, ${args.actor}, 1, ${args.queries}, ${args.bytes}, ${args.ms}, ${args.at}::timestamptz)
        on conflict (bucket, method, route, page, actor) do update
          set calls = network_usage.calls + 1, queries = network_usage.queries + excluded.queries, db_bytes = network_usage.db_bytes + excluded.db_bytes,
              ms = network_usage.ms + excluded.ms, last_at = excluded.last_at`);
    }
  } catch {
    /* the log is optional */
  }
}

/** One line per request type / page / who, for the chosen period. */
export async function usageReport(db: Database, days: number | null, now: Date = new Date()): Promise<UsageReport> {
  const since = days === null ? null : new Date(now.getTime() - days * 86_400_000);
  try {
    const where = since ? sql`where u.bucket >= ${since.toISOString()}::timestamptz` : sql``;
    let rows: Record<string, unknown>[];
    try {
      rows = rowsOf<Record<string, unknown>>(
        await db.execute(sql`
          select u.method, u.route, u.page, u.actor, u.sheet_id, ms.name as sheet_name, mw.name as workbook_name,
                 sum(u.calls)::int as calls, sum(u.queries)::int as queries, sum(u.db_bytes)::bigint as bytes, sum(u.ms)::bigint as ms, max(u.last_at) as last_at
            from network_usage u
            left join master_sheets ms on ms.id = u.sheet_id
            left join master_workbooks mw on mw.id = ms.master_workbook_id
           ${where}
           group by 1, 2, 3, 4, 5, 6, 7
           order by sum(u.db_bytes) desc
           limit 2000`),
      );
    } catch {
      // Before migration 0019 there is no worksheet column.
      rows = rowsOf<Record<string, unknown>>(
        await db.execute(sql`
          select u.method, u.route, u.page, u.actor, sum(u.calls)::int as calls, sum(u.queries)::int as queries, sum(u.db_bytes)::bigint as bytes, sum(u.ms)::bigint as ms, max(u.last_at) as last_at
            from network_usage u ${where}
           group by 1, 2, 3, 4
           order by sum(u.db_bytes) desc
           limit 2000`),
      );
    }
    const first = rowsOf<Record<string, unknown>>(await db.execute(sql`select min(bucket) as at from network_usage`))[0]?.at;
    const out: UsageRow[] = rows.map((r) => {
      const method = String(r.method);
      const route = String(r.route);
      const calls = Number(r.calls);
      const bytes = Number(r.bytes);
      return { method, route, label: usageLabel(method, route), page: String(r.page ?? ''), actor: String(r.actor), sheetName: r.sheet_id && r.sheet_id !== NO_SHEET ? String(r.sheet_name ?? '(removed worksheet)') : '', workbookName: r.sheet_id && r.sheet_id !== NO_SHEET ? String(r.workbook_name ?? '') : '', calls, queries: Number(r.queries), bytes, bytesPerCall: calls ? Math.round(bytes / calls) : 0, ms: Number(r.ms), lastAt: r.last_at ? new Date(r.last_at as string).toISOString() : null };
    });
    return { rows: out, measuring: true, since: first ? new Date(first as string).toISOString() : null, totalBytes: out.reduce((n, r) => n + r.bytes, 0), totalCalls: out.reduce((n, r) => n + r.calls, 0) };
  } catch {
    return { rows: [], measuring: false, since: null, totalBytes: 0, totalCalls: 0 };
  }
}
