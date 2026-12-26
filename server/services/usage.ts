import { AsyncLocalStorage } from 'node:async_hooks';
import { sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { NO_SHEET, cleanPage, pageWithFile, routeKey, sheetIdOf, usageLabel } from '../../shared/usage-labels.js';
import type { NetworkEventsReport, NetworkTab, NetworkTabRow, NetworkView, UsageReport, UsageRow } from '../../shared/schemas/reports.js';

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

/** An id sent by the browser (one per page load, one per page view), kept only if it looks like one. */
export const cleanId = (value: string | null | undefined): string => (/^[A-Za-z0-9-]{1,40}$/.test(value ?? '') ? (value as string) : '');
const KEEP_EVENTS_DAYS = 30;

interface UsageInput {
  method: string;
  path: string;
  page: string | null;
  actor: string;
  counter: UsageCounter;
  ms: number;
  tab?: string | null;
  view?: string | null;
  now?: Date;
}

/**
 * Writes one request to the per-request log (browser tab and page view) and to its hour's line, in ONE statement. Best effort: the log is
 * optional. Now and then the lines of the per-request log older than 30 days are removed.
 */
export async function recordUsage(db: Database, input: UsageInput): Promise<void> {
  if (input.counter.queries === 0) return; // nothing was read from the database
  const at = input.now ?? new Date();
  const bucket = new Date(Math.floor(at.getTime() / 3_600_000) * 3_600_000);
  const a = { bucket: bucket.toISOString(), at: at.toISOString(), method: input.method, route: routeKey(input.path), page: cleanPage(input.page), actor: input.actor, sheet: sheetIdOf(input.path), queries: input.counter.queries, bytes: Math.round(input.counter.bytes), ms: Math.round(input.ms) };
  const event = sql`
    insert into network_usage_events (at, tab_id, view_id, page, method, route, actor, sheet_id, queries, db_bytes, ms)
    values (${a.at}::timestamptz, ${cleanId(input.tab)}, ${cleanId(input.view)}, ${pageWithFile(input.page)}, ${a.method}, ${a.route}, ${a.actor}, ${a.sheet}::uuid, ${a.queries}, ${a.bytes}, ${a.ms})`;
  const adding = sql`do update
      set calls = network_usage.calls + 1, queries = network_usage.queries + excluded.queries, db_bytes = network_usage.db_bytes + excluded.db_bytes,
          ms = network_usage.ms + excluded.ms, last_at = excluded.last_at`;
  const hour = sql`
    insert into network_usage (bucket, method, route, page, actor, sheet_id, calls, queries, db_bytes, ms, last_at)
    values (${a.bucket}::timestamptz, ${a.method}, ${a.route}, ${a.page}, ${a.actor}, ${a.sheet}::uuid, 1, ${a.queries}, ${a.bytes}, ${a.ms}, ${a.at}::timestamptz)
    on conflict (bucket, method, route, page, actor, sheet_id) ${adding}`;
  const attempt = async (query: ReturnType<typeof sql>) => {
    try {
      await db.execute(query);
      return true;
    } catch {
      return false;
    }
  };
  if (await attempt(sql`with ev as (${event}) ${hour}`)) {
    if (Math.random() < 0.02) await attempt(sql`delete from network_usage_events where at < ${new Date(at.getTime() - KEEP_EVENTS_DAYS * 86_400_000).toISOString()}::timestamptz`);
    return;
  }
  // The per-request log (migration 0021) or the worksheet column (0019) is not there yet: write what the database can take.
  await attempt(event);
  if (await attempt(hour)) return;
  await attempt(sql`
    insert into network_usage (bucket, method, route, page, actor, calls, queries, db_bytes, ms, last_at)
    values (${a.bucket}::timestamptz, ${a.method}, ${a.route}, ${a.page}, ${a.actor}, 1, ${a.queries}, ${a.bytes}, ${a.ms}, ${a.at}::timestamptz)
    on conflict (bucket, method, route, page, actor) ${adding}`);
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

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** The page without the id of its file: "/admin/workbooks/:id". */
const eventPage = sql.raw(`split_part(regexp_replace(e.page, '${ID}', ':id'), '?', 1)`);

/** Name of the file a page view was about. Lines from before the file was recorded only know the worksheets that were read. */
function viewFile(r: Record<string, unknown>): string {
  const page = String(r.page ?? '');
  if (r.vendor_file) return `${String(r.vendor_file)}.xlsx`;
  if (r.master_file) return String(r.master_file);
  if (!r.sheet_file || !/^\/(admin|vendor)\/(vendor-)?workbooks\/:id/.test(page)) return '';
  return page.startsWith('/admin/workbooks/') ? String(r.sheet_file) : `${String(r.sheet_file)} (vendor not recorded)`;
}

/** Per browser tab and per page view, for the chosen period (needs migration 0021; before it `measuring` is false). */
export async function networkEventsReport(db: Database, days: number | null, now: Date = new Date()): Promise<NetworkEventsReport> {
  const empty: NetworkEventsReport = { measuring: false, since: null, totalBytes: 0, totalRequests: 0, views: [], tabs: [], rows: [] };
  try {
    const keep = new Date(now.getTime() - KEEP_EVENTS_DAYS * 86_400_000);
    const since = days === null ? keep : new Date(Math.max(keep.getTime(), now.getTime() - days * 86_400_000));
    const where = sql`where e.at >= ${since.toISOString()}::timestamptz`;
    const iso = (v: unknown) => new Date(v as string).toISOString();
    const viewRows = rowsOf<Record<string, unknown>>(
      await db.execute(sql`
        select v.*, vw.code as vendor_file, mw.name as master_file, sw.name as sheet_file from (
          select e.tab_id, e.view_id, min(${eventPage}) as page, max(substring(e.page from ${sql.raw(`'${ID}'`)})) as file_id,
                 max(nullif(e.sheet_id::text, ${NO_SHEET})) as sheet_id, min(e.actor) as actor, min(e.at) as at, count(*)::int as requests, sum(e.queries)::int as queries, sum(e.db_bytes)::bigint as bytes
            from network_usage_events e ${where}
           group by e.tab_id, e.view_id
           order by min(e.at) desc
           limit 300) v
          left join vendor_workbooks vw on vw.id = v.file_id::uuid
          left join master_workbooks mw on mw.id = v.file_id::uuid
          left join master_sheets sh on sh.id = v.sheet_id::uuid
          left join master_workbooks sw on sw.id = sh.master_workbook_id
        order by v.at asc`),
    );
    const tabRows = rowsOf<Record<string, unknown>>(
      await db.execute(sql`
        select e.tab_id, min(e.at) as first_at, max(e.at) as last_at, count(distinct e.view_id)::int as views, count(*)::int as requests, sum(e.queries)::int as queries, sum(e.db_bytes)::bigint as bytes
          from network_usage_events e ${where}
         group by e.tab_id
         order by min(e.at) desc
         limit 200`),
    );
    const actionRows = rowsOf<Record<string, unknown>>(
      await db.execute(sql`
        select e.tab_id, e.method, e.route, ${eventPage} as page, e.actor, e.sheet_id, ms.name as sheet_name, mw.name as workbook_name,
               count(*)::int as calls, sum(e.queries)::int as queries, sum(e.db_bytes)::bigint as bytes, sum(e.ms)::bigint as ms, max(e.at) as last_at
          from network_usage_events e
          left join master_sheets ms on ms.id = e.sheet_id
          left join master_workbooks mw on mw.id = ms.master_workbook_id
         ${where}
         group by 1, 2, 3, 4, 5, 6, 7, 8
         order by sum(e.db_bytes) desc
         limit 3000`),
    );
    const first = rowsOf<Record<string, unknown>>(await db.execute(sql`select min(at) as at from network_usage_events`))[0]?.at;
    const views: NetworkView[] = viewRows.map((r) => ({ tabId: String(r.tab_id), viewId: String(r.view_id), page: String(r.page ?? ''), workbookName: viewFile(r), actor: String(r.actor), at: iso(r.at), requests: Number(r.requests), queries: Number(r.queries), bytes: Number(r.bytes) }));
    const tabs: NetworkTab[] = tabRows.map((r) => ({ tabId: String(r.tab_id), firstAt: iso(r.first_at), lastAt: iso(r.last_at), views: Number(r.views), requests: Number(r.requests), queries: Number(r.queries), bytes: Number(r.bytes) }));
    const rows: NetworkTabRow[] = actionRows.map((r) => {
      const method = String(r.method);
      const route = String(r.route);
      const calls = Number(r.calls);
      const bytes = Number(r.bytes);
      const has = r.sheet_id && r.sheet_id !== NO_SHEET;
      return { tabId: String(r.tab_id), method, route, label: usageLabel(method, route), page: String(r.page ?? ''), actor: String(r.actor), sheetName: has ? String(r.sheet_name ?? '(removed worksheet)') : '', workbookName: has ? String(r.workbook_name ?? '') : '', calls, queries: Number(r.queries), bytes, bytesPerCall: calls ? Math.round(bytes / calls) : 0, ms: Number(r.ms), lastAt: r.last_at ? iso(r.last_at) : null };
    });
    return { measuring: true, since: first ? iso(first) : null, totalBytes: tabs.reduce((n, t) => n + t.bytes, 0), totalRequests: tabs.reduce((n, t) => n + t.requests, 0), views, tabs, rows };
  } catch {
    return empty;
  }
}
