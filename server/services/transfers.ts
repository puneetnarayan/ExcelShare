import { eq, sql } from 'drizzle-orm';
import type { TransferReport, TransferRow } from '../../shared/schemas/reports.js';
import type { Database } from '../db/client.js';
import { orUntilMigrated } from '../db/tolerant.js';
import { departments, masterSheets, masterWorkbooks, procurementCategories, vendors, vendorWorkbooks, workbookTransfers } from '../db/schema/index.js';
import { neonCapacity } from './reports.js';

export type TransferKind = 'master' | 'vendor' | 'admin-vendor';

/**
 * Notes that a worksheet document was served and how large it was. Best effort: opening a workbook never fails because of this
 * (for example before migration 0017 has been applied).
 */
export async function recordTransfer(db: Database, input: { kind: TransferKind; sheetId: string; vendorWorkbookId?: string }, document: unknown, bytesOverride?: number): Promise<void> {
  try {
    const bytes = bytesOverride ?? Buffer.byteLength(JSON.stringify(document ?? null));
    let masterWorkbookId: string | null = null;
    if (input.kind === 'master') {
      const [s] = await db.select({ id: masterSheets.masterWorkbookId }).from(masterSheets).where(eq(masterSheets.id, input.sheetId)).limit(1);
      masterWorkbookId = s?.id ?? null;
    }
    await db.insert(workbookTransfers).values({ kind: input.kind, sheetId: input.sheetId, bytes, masterWorkbookId, vendorWorkbookId: input.vendorWorkbookId ?? null });
  } catch {
    /* the log is optional */
  }
}

type Agg = { wb: string; sheet: string; n: number; month: number; total: number; latest: number; last: Date | null };

/**
 * Per workbook: the size of one full open (each worksheet's latest served size added up), how many times it was opened (the most any
 * one worksheet was served), and the MB that opens added this month and in total. An estimate from the JSON served to the browser.
 */
export async function transferReport(db: Database, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch, now: Date = new Date()): Promise<TransferReport> {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [neon, masters, vws] = await Promise.all([
    neonCapacity(env, fetchImpl),
    db
      .select({ id: masterWorkbooks.id, code: masterWorkbooks.code, name: masterWorkbooks.name, department: departments.name, pkgCode: procurementCategories.code, pkgName: procurementCategories.name })
      .from(masterWorkbooks)
      .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
      .innerJoin(departments, eq(departments.id, procurementCategories.departmentId)),
    db
      .select({ id: vendorWorkbooks.id, masterId: vendorWorkbooks.masterWorkbookId, code: vendorWorkbooks.code, vendorName: vendors.name, wbName: masterWorkbooks.name, department: departments.name, pkgCode: procurementCategories.code, pkgName: procurementCategories.name })
      .from(vendorWorkbooks)
      .innerJoin(vendors, eq(vendors.id, vendorWorkbooks.vendorId))
      .innerJoin(masterWorkbooks, eq(masterWorkbooks.id, vendorWorkbooks.masterWorkbookId))
      .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
      .innerJoin(departments, eq(departments.id, procurementCategories.departmentId)),
  ]);
  const aggregate = async (): Promise<{ master: Agg[]; vendor: Agg[]; measuring: boolean }> => {
    const res = (await db.execute(sql`
      select (case when kind = 'master' then 'm' else 'v' end) as grp,
             coalesce(master_workbook_id, vendor_workbook_id)::text as wb, sheet_id::text as sheet,
             count(*)::int as n,
             coalesce(sum(bytes) filter (where created_at >= ${monthStart.toISOString()}::timestamptz), 0)::bigint as month,
             sum(bytes)::bigint as total,
             coalesce((array_agg(bytes order by created_at desc) filter (where bytes > 0))[1], 0)::bigint as latest,
             max(created_at) as last
        from workbook_transfers
       where coalesce(master_workbook_id, vendor_workbook_id) is not null
       group by 1, 2, 3`)) as unknown as { rows?: Record<string, unknown>[] } & Record<string, unknown>[];
    const rows = (res.rows ?? res) as Record<string, unknown>[];
    const map = (g: string): Agg[] => rows.filter((r) => r.grp === g).map((r) => ({ wb: String(r.wb), sheet: String(r.sheet), n: Number(r.n), month: Number(r.month), total: Number(r.total), latest: Number(r.latest), last: r.last ? new Date(r.last as string) : null }));
    return { master: map('m'), vendor: map('v'), measuring: true };
  };
  // Until a workbook has been opened (and measured), one open is estimated from the text size of what is stored for it:
  // the master's columns, rows and cells, plus (for a vendor's copy) that vendor's answers.
  const estimateRows = async (query: ReturnType<typeof sql>): Promise<Map<string, number>> => {
    const res = (await db.execute(query)) as unknown as { rows?: Record<string, unknown>[] } & Record<string, unknown>[];
    return new Map(((res.rows ?? res) as Record<string, unknown>[]).map((r) => [String(r.id), Number(r.b) || 0]));
  };
  const [masterEstimate, answerEstimate] = await Promise.all([
    estimateRows(sql`
      select id, sum(b)::bigint as b from (
        select ms.master_workbook_id::text as id, sum(octet_length(t::text)) as b from master_cells t join master_sheets ms on ms.id = t.sheet_id group by 1
        union all select ms.master_workbook_id::text, sum(octet_length(t::text)) from master_columns t join master_sheets ms on ms.id = t.sheet_id group by 1
        union all select ms.master_workbook_id::text, sum(octet_length(t::text)) from master_rows t join master_sheets ms on ms.id = t.sheet_id group by 1
      ) x group by id`),
    estimateRows(sql`select vs.vendor_workbook_id::text as id, sum(octet_length(r::text))::bigint as b from vendor_responses r join vendor_sheets vs on vs.id = r.vendor_sheet_id group by 1`),
  ]);
  const agg = await orUntilMigrated(aggregate, async () => ({ master: [] as Agg[], vendor: [] as Agg[], measuring: false }));
  const fold = (list: Agg[]) => {
    const out = new Map<string, { perOpen: number; opens: number; month: number; total: number; last: Date | null }>();
    for (const a of list) {
      const o = out.get(a.wb) ?? { perOpen: 0, opens: 0, month: 0, total: 0, last: null };
      o.perOpen += a.latest;
      o.opens = Math.max(o.opens, a.n);
      o.month += a.month;
      o.total += a.total;
      if (a.last && (!o.last || a.last > o.last)) o.last = a.last;
      out.set(a.wb, o);
    }
    return out;
  };
  const m = fold(agg.master);
  const v = fold(agg.vendor);
  const row = (id: string, kind: 'master' | 'vendor', estimate: number, code: string, name: string, vendorName: string | null, department: string, packageName: string, f: ReturnType<typeof fold>): TransferRow => {
    const x = f.get(id);
    return { id, kind, code, name, vendorName, department, packageName, perOpenBytes: x ? x.perOpen : estimate, perOpenEstimated: !x, opens: x?.opens ?? 0, monthBytes: x?.month ?? 0, totalBytes: x?.total ?? 0, lastAt: x?.last ? x.last.toISOString() : null };
  };
  const rows: TransferRow[] = [
    ...masters.map((w) => row(w.id, 'master', masterEstimate.get(w.id) ?? 0, w.code, w.name, null, w.department, `${w.pkgName} (${w.pkgCode})`, m)),
    ...vws.map((w) => row(w.id, 'vendor', (masterEstimate.get(w.masterId) ?? 0) + (answerEstimate.get(w.id) ?? 0), w.code, w.wbName, w.vendorName, w.department, `${w.pkgName} (${w.pkgCode})`, v)),
  ].sort((a, b) => b.monthBytes - a.monthBytes || b.totalBytes - a.totalBytes || a.code.localeCompare(b.code));
  const own = neon.projects.find((p) => p.current) ?? null;
  return {
    rows,
    measuring: agg.measuring,
    monthStart: monthStart.toISOString(),
    monthBytes: rows.reduce((s, r) => s + r.monthBytes, 0),
    totalBytes: rows.reduce((s, r) => s + r.totalBytes, 0),
    neon: { configured: neon.configured, transferBytes: own?.transferBytes ?? null, limitBytes: neon.transferLimitBytes, resetsAt: own?.resetsAt ?? null },
  };
}
