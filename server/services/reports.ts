import { eq, sql, type SQL } from 'drizzle-orm';
import type { ConnectionsReport, FlowFile, FlowPackage, FlowReport, IdleReport, IdleRow, NeonCapacity, NeonProjectUsage, PackageStorageRow, StorageReport, StorageRow } from '../../shared/schemas/reports.js';
import type { Database } from '../db/client.js';
import { orUntilMigrated } from '../db/tolerant.js';
import { excelPasswordFlags } from './excel-password.js';
import { masterWorkbooks, procurementCategories, users, vendorAssignments, vendorMembers, vendorWorkbookUsers, vendorWorkbooks, vendors } from '../db/schema/index.js';

/** Package = master workbook. Everything here is read-only. */

export async function connectionsReport(db: Database, departmentId: string | null = null): Promise<ConnectionsReport> {
  // Cc lists need migration 0006; until it is applied the report shows them as empty.
  const rowsWith = (cc: SQL<string[]> | typeof vendorAssignments.ccEmails, frozen: SQL<boolean>) =>
    db
    .select({
      assignmentId: vendorAssignments.id,
      status: vendorAssignments.status,
      vendorId: vendors.id,
      vendorCode: vendors.code,
      vendorName: vendors.name,
      toEmail: vendors.contactEmail,
      ccEmails: cc,
      frozen,
      packageId: masterWorkbooks.id,
      packageCode: masterWorkbooks.code,
      packageName: masterWorkbooks.name,
      vendorWorkbookCode: vendorWorkbooks.code,
      vendorWorkbookId: vendorWorkbooks.id,
      vendorWorkbookStatus: vendorWorkbooks.status,
      assignedAt: vendorAssignments.assignedAt,
      lastActivityAt: vendorWorkbooks.lastActivityAt,
    })
    .from(vendorAssignments)
    .innerJoin(vendors, eq(vendors.id, vendorAssignments.vendorId))
    .innerJoin(masterWorkbooks, eq(masterWorkbooks.id, vendorAssignments.masterWorkbookId))
    .leftJoin(vendorWorkbooks, eq(vendorWorkbooks.assignmentId, vendorAssignments.id));
  const rows = await orUntilMigrated(
    () => rowsWith(vendorAssignments.ccEmails, sql<boolean>`${vendorAssignments.frozenAt} is not null`),
    () => rowsWith(sql<string[]>`'{}'::text[]`, sql<boolean>`false`),
  );
  const withPassword = await excelPasswordFlags(db);
  const flag = <T extends { vendorWorkbookId: string | null; assignedAt: Date; lastActivityAt: Date | null }>(r: T) => ({ ...r, assignedAt: r.assignedAt.toISOString(), lastActivityAt: r.lastActivityAt?.toISOString() ?? null, hasExcelPassword: !!r.vendorWorkbookId && withPassword.has(r.vendorWorkbookId) });
  const members = await db
    .select({ email: users.email, name: users.displayName, active: users.isActive, vendorId: vendors.id, vendorName: vendors.name })
    .from(vendorMembers)
    .innerJoin(users, eq(users.id, vendorMembers.userId))
    .innerJoin(vendors, eq(vendors.id, vendorMembers.vendorId));
  if (departmentId) {
    const ids = new Set((await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.departmentId, departmentId))).map((v) => v.id));
    return { assignments: rows.filter((r) => ids.has(r.vendorId)).map(flag), users: members.filter((m) => ids.has(m.vendorId)) };
  }
  return { assignments: rows.map(flag), users: members };
}

/* ----------------------------------------------------------------- storage */

type Raw = { vendor_id: string | null; master_id: string | null; b: string | number };

/**
 * Payload bytes (PostgreSQL's pg_column_size of each row) attributed to a vendor and/or a package. It is the size of the
 * stored rows, not of the files on disk: indexes, free space and system tables are NOT included, so the attributed
 * total is always below the database size reported by PostgreSQL.
 */
async function attributedRows(db: Database): Promise<{ vendorId: string | null; masterId: string | null; bytes: number }[]> {
  const result = (await db.execute(sql`
    select vw.vendor_id, vw.master_workbook_id as master_id, sum(pg_column_size(r.*))::bigint as b
      from vendor_responses r join vendor_sheets vs on vs.id = r.vendor_sheet_id join vendor_workbooks vw on vw.id = vs.vendor_workbook_id group by 1, 2
    union all select vw.vendor_id, vw.master_workbook_id, sum(pg_column_size(s.*))::bigint from submissions s join vendor_workbooks vw on vw.id = s.vendor_workbook_id group by 1, 2
    union all select vw.vendor_id, vw.master_workbook_id, sum(pg_column_size(s.*))::bigint from vendor_sheets s join vendor_workbooks vw on vw.id = s.vendor_workbook_id group by 1, 2
    union all select vw.vendor_id, vw.master_workbook_id, sum(pg_column_size(vw.*))::bigint from vendor_workbooks vw group by 1, 2
    union all select vw.vendor_id, vw.master_workbook_id, sum(pg_column_size(h.*))::bigint from cell_change_history h join vendor_workbooks vw on vw.id = h.vendor_workbook_id group by 1, 2
    union all select vw.vendor_id, vw.master_workbook_id, sum(pg_column_size(a.*))::bigint from workbook_visits a join vendor_workbooks vw on vw.id = a.vendor_workbook_id group by 1, 2
    union all select vw.vendor_id, vw.master_workbook_id, sum(pg_column_size(a.*))::bigint from workbook_sessions a join vendor_workbooks vw on vw.id = a.vendor_workbook_id group by 1, 2
    union all select vw.vendor_id, vw.master_workbook_id, sum(pg_column_size(a.*))::bigint from notification_log a join vendor_workbooks vw on vw.id = a.vendor_workbook_id group by 1, 2
    union all select a.vendor_id, a.master_workbook_id, sum(pg_column_size(a.*))::bigint from vendor_assignments a group by 1, 2
    union all select null::uuid, ms.master_workbook_id, sum(pg_column_size(ms.*))::bigint from master_sheets ms group by 1, 2
    union all select null::uuid, ms.master_workbook_id, sum(pg_column_size(t.*))::bigint from master_columns t join master_sheets ms on ms.id = t.sheet_id group by 1, 2
    union all select null::uuid, ms.master_workbook_id, sum(pg_column_size(t.*))::bigint from master_rows t join master_sheets ms on ms.id = t.sheet_id group by 1, 2
    union all select null::uuid, ms.master_workbook_id, sum(pg_column_size(t.*))::bigint from master_cells t join master_sheets ms on ms.id = t.sheet_id group by 1, 2
    union all select null::uuid, h.master_workbook_id, sum(pg_column_size(h.*))::bigint from cell_change_history h where h.vendor_workbook_id is null group by 1, 2
  `)) as unknown as { rows?: Raw[] } & Raw[];
  const rows = result.rows ?? result;
  return rows.map((r) => ({ vendorId: r.vendor_id, masterId: r.master_id, bytes: Number(r.b) || 0 }));
}

async function databaseFacts(db: Database): Promise<{ name: string | null; bytes: number | null }> {
  try {
    const res = (await db.execute(sql`select current_database() as name, pg_database_size(current_database())::bigint as size`)) as unknown as { rows?: { name?: string; size?: string | number }[] } & { name?: string; size?: string | number }[];
    const row = res.rows?.[0] ?? res[0];
    return { name: row?.name ?? null, bytes: row?.size === undefined ? null : Number(row.size) };
  } catch {
    return { name: null, bytes: null };
  }
}

export async function storageReport(db: Database, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): Promise<StorageReport> {
  const [attributed, vendorList, packageList, facts, neon] = await Promise.all([
    attributedRows(db),
    db.select({ id: vendors.id, code: vendors.code, name: vendors.name, status: vendors.status }).from(vendors),
    db
      .select({ id: masterWorkbooks.id, code: masterWorkbooks.code, name: masterWorkbooks.name, status: masterWorkbooks.status, category: procurementCategories.code })
      .from(masterWorkbooks)
      .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId)),
    databaseFacts(db),
    neonCapacity(env, fetchImpl),
  ]);
  const vendorBytes = new Map<string, number>();
  const pkgMaster = new Map<string, number>();
  const pkgVendor = new Map<string, number>();
  const pkgVendors = new Map<string, Set<string>>();
  let total = 0;
  for (const r of attributed) {
    total += r.bytes;
    if (r.vendorId) vendorBytes.set(r.vendorId, (vendorBytes.get(r.vendorId) ?? 0) + r.bytes);
    if (r.masterId) {
      (r.vendorId ? pkgVendor : pkgMaster).set(r.masterId, ((r.vendorId ? pkgVendor : pkgMaster).get(r.masterId) ?? 0) + r.bytes);
      if (r.vendorId) pkgVendors.set(r.masterId, (pkgVendors.get(r.masterId) ?? new Set()).add(r.vendorId));
    }
  }
  const vRows: StorageRow[] = vendorList.map((v) => ({ id: v.id, code: v.code, name: v.name, status: v.status, bytes: vendorBytes.get(v.id) ?? 0 })).sort((a, b) => b.bytes - a.bytes);
  const pRows: PackageStorageRow[] = packageList
    .map((p) => {
      const m = pkgMaster.get(p.id) ?? 0;
      const v = pkgVendor.get(p.id) ?? 0;
      return { id: p.id, code: p.code, name: p.name, status: p.status, bytes: m + v, masterBytes: m, vendorBytes: v, vendors: pkgVendors.get(p.id)?.size ?? 0 };
    })
    .sort((a, b) => b.bytes - a.bytes);
  return { databaseBytes: facts.bytes, databaseName: facts.name, vendors: vRows, packages: pRows, attributedBytes: total, neon };
}

/* ------------------------------------------------------------ Neon capacity */

const GIB = 1024 ** 3;
const NEON_API = 'https://console.neon.tech/api/v2';
const CAPACITY_CACHE_MS = 60_000;
/** Projects read at the same time (three calls each). */
const CAPACITY_PARALLEL = 8;
let capacityCache: { at: number; key: string; value: NeonCapacity } | null = null;
/** A reading that is still running: the pages and the side panel that ask at the same moment share it. */
let capacityPending: { key: string; fetchImpl: typeof fetch; result: Promise<NeonCapacity> } | null = null;
export function resetNeonCapacityCache(): void {
  capacityCache = null;
  capacityPending = null;
}

function limits(env: NodeJS.ProcessEnv) {
  const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  // Defaults are the Neon Free plan limits stated in Neon's plans documentation (1 GB per project, 20 GB in total).
  return {
    perProject: num(env.NEON_PROJECT_LIMIT_GB, 1) * GIB,
    total: num(env.NEON_TOTAL_LIMIT_GB, 20) * GIB,
    transfer: num(env.NEON_TRANSFER_LIMIT_GB, 5) * GIB,
    computeSeconds: num(env.NEON_COMPUTE_LIMIT_CUH, 100) * 3600,
    projects: Math.round(num(env.NEON_PROJECTS_LIMIT, 100)),
  };
}

/**
 * Storage of EVERY project in the Neon account (all apps that use it), from Neon's API.
 * Needs NEON_API_KEY (server-side only; never sent to the browser or logged). Without it the report says so.
 */
export async function neonCapacity(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): Promise<NeonCapacity> {
  const { perProject, total, transfer, computeSeconds, projects: projectsLimit } = limits(env);
  const base: NeonCapacity = { configured: false, perProjectLimitBytes: perProject, totalLimitBytes: total, transferLimitBytes: transfer, computeLimitSeconds: computeSeconds, projectsLimit, usedBytes: 0, projects: [], fetchedAt: null };
  const key = env.NEON_API_KEY?.trim();
  if (!key) return base;
  // A key is one token. A value with spaces or line breaks was pasted wrongly (and would be echoed by the HTTP library's error), so it is never sent.
  if (/\s/.test(key)) return { ...base, configured: true, error: 'NEON_API_KEY is not a single key (it contains spaces or line breaks). Paste only the API key.' };
  if (capacityCache && capacityCache.key === key && Date.now() - capacityCache.at < CAPACITY_CACHE_MS) return capacityCache.value;
  if (capacityPending?.key === key && capacityPending.fetchImpl === fetchImpl) return capacityPending.result;
  const pending = { key, fetchImpl, result: readCapacity(env, key, base, fetchImpl) };
  capacityPending = pending;
  try {
    return await pending.result;
  } finally {
    if (capacityPending === pending) capacityPending = null;
  }
}

/** Asks Neon. Its API answers per project and per subject, so many calls are needed: they go out together instead of one after the other. */
async function readCapacity(env: NodeJS.ProcessEnv, key: string, base: NeonCapacity, fetchImpl: typeof fetch): Promise<NeonCapacity> {
  const get = async <T>(path: string): Promise<T> => {
    const res = await fetchImpl(`${NEON_API}${path}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Neon API responded ${res.status}`);
    return (await res.json()) as T;
  };
  try {
    const org = env.NEON_ORG_ID?.trim();
    const list = await get<{ projects?: { id: string; name: string; proxy_host?: string }[] }>(`/projects?limit=100${org ? `&org_id=${encodeURIComponent(org)}` : ''}`);
    const items = list.projects ?? [];
    // This app's own database: the endpoint id in DATABASE_URL (ep-xxxx, the "-pooler" suffix removed) belongs to exactly one project.
    const ownEndpoint = /(ep-[a-z0-9-]+?)(?:-pooler)?\./.exec(env.DATABASE_URL ?? '')?.[1] ?? null;
    const projects: NeonProjectUsage[] = [];
    const read = async (p: { id: string; name: string }): Promise<NeonProjectUsage> => {
      const id = encodeURIComponent(p.id);
      const [branches, detail, endpoints] = await Promise.all([
        get<{ branches?: { logical_size?: number | null }[] }>(`/projects/${id}/branches`).then((b) => b.branches ?? []),
        // The list leaves out this month's transfer and compute; the single-project record has them (null if Neon does not send them).
        get<{ project?: { data_transfer_bytes?: number; compute_time_seconds?: number; consumption_period_end?: string } }>(`/projects/${id}`).then((d) => d.project, () => undefined),
        ownEndpoint ? get<{ endpoints?: { id: string }[] }>(`/projects/${id}/endpoints`).then((e) => e.endpoints ?? [], () => []) : [],
      ]);
      return {
        id: p.id,
        name: p.name,
        usedBytes: branches.reduce((s, x) => s + (x.logical_size ?? 0), 0),
        limitBytes: base.perProjectLimitBytes,
        branches: branches.length,
        transferBytes: typeof detail?.data_transfer_bytes === 'number' ? detail.data_transfer_bytes : null,
        computeSeconds: typeof detail?.compute_time_seconds === 'number' ? detail.compute_time_seconds : null,
        resetsAt: typeof detail?.consumption_period_end === 'string' ? detail.consumption_period_end : null,
        current: endpoints.some((e) => e.id === ownEndpoint),
      };
    };
    for (let i = 0; i < items.length; i += CAPACITY_PARALLEL) projects.push(...(await Promise.all(items.slice(i, i + CAPACITY_PARALLEL).map(read))));
    projects.sort((a, b) => b.usedBytes - a.usedBytes);
    const value: NeonCapacity = { ...base, configured: true, projects, usedBytes: projects.reduce((s, p) => s + p.usedBytes, 0), fetchedAt: new Date().toISOString() };
    capacityCache = { at: Date.now(), key, value };
    return value;
  } catch (err) {
    // The message never contains the key (it is only ever sent in a header).
    // Only our own status message is shown; other errors (from the HTTP library) can quote the key and are replaced.
    const own = err instanceof Error && /^Neon API responded \d+$/.test(err.message);
    return { ...base, configured: true, error: own ? (err as Error).message : err instanceof Error && err.name === 'TimeoutError' ? 'Neon API did not answer in time' : 'Neon API request failed' };
  }
}

/* -------------------------------------------------------------------- idle */

/**
 * How long each active vendor file has been untouched. Vendor side = the file's own activity stamp, vendor-role audit
 * entries and vendor cell changes; Admin side = Admin audit entries about the file and Admin cell changes. Audit entries
 * older than the retention window may have been pruned; the file's own activity stamp is kept.
 */
export async function idleReport(db: Database, now: Date = new Date(), departmentId: string | null = null): Promise<IdleReport> {
  const res = (await db.execute(sql`
    select vw.id as id, vw.code as code, vw.status as status, vw.created_at as assigned_at,
           v.id as vendor_id, v.name as vendor_name, mw.code as package_code, mw.name as package_name,
           greatest(
             vw.last_activity_at,
             (select max(a.created_at) from activity_logs a where a.vendor_workbook_id = vw.id and a.actor_role in ('VENDOR_ADMIN', 'VENDOR_MEMBER')),
             (select max(h.created_at) from cell_change_history h where h.vendor_workbook_id = vw.id and h.changed_by_role in ('VENDOR_ADMIN', 'VENDOR_MEMBER'))
           ) as last_vendor,
           greatest(
             (select max(a.created_at) from activity_logs a where a.vendor_workbook_id = vw.id and a.actor_role = 'ADMIN'),
             (select max(h.created_at) from cell_change_history h where h.vendor_workbook_id = vw.id and h.changed_by_role = 'ADMIN')
           ) as last_admin
      from vendor_workbooks vw
      join vendor_assignments va on va.id = vw.assignment_id and va.status = 'ACTIVE'
      join vendors v on v.id = vw.vendor_id
      join master_workbooks mw on mw.id = vw.master_workbook_id
     where mw.status <> 'ARCHIVED'
  `)) as unknown as { rows?: Record<string, unknown>[] } & Record<string, unknown>[];
  const iso = (x: unknown): string | null => (x ? new Date(x as string | Date).toISOString() : null);
  const rows: IdleRow[] = ((res.rows ?? res) as Record<string, unknown>[]).map((r) => {
    const lastVendorAt = iso(r.last_vendor);
    const lastAdminAt = iso(r.last_admin);
    const assignedAt = iso(r.assigned_at)!;
    const last = [lastVendorAt, lastAdminAt, assignedAt].filter((x): x is string => !!x).sort().at(-1)!;
    return { vendorWorkbookId: String(r.id), workbookCode: String(r.code), status: String(r.status), vendorId: String(r.vendor_id), vendorName: String(r.vendor_name), packageCode: String(r.package_code), packageName: String(r.package_name), lastVendorAt, lastAdminAt, lastTouchedAt: last, assignedAt };
  });
  rows.sort((a, b) => a.lastTouchedAt.localeCompare(b.lastTouchedAt)); // longest untouched first
  if (departmentId) {
    const ids = new Set((await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.departmentId, departmentId))).map((v) => v.id));
    return { now: now.toISOString(), rows: rows.filter((r) => ids.has(r.vendorId)) };
  }
  return { now: now.toISOString(), rows };
}

/* ----------------------------------------------------------------- flow */

type RawRow = Record<string, unknown>;
const rowsOf = (res: unknown): RawRow[] => ((res as { rows?: RawRow[] }).rows ?? (res as RawRow[])) as RawRow[];

/** Everything the flow diagrams need: every package, and one entry per vendor allotment with its progress and review state. */
export async function flowReport(db: Database, departmentId: string | null = null): Promise<FlowReport> {
  const conn = await connectionsReport(db, departmentId);
  const pkgs = await db
    .select({ id: masterWorkbooks.id, code: masterWorkbooks.code, name: masterWorkbooks.name, status: masterWorkbooks.status, version: masterWorkbooks.currentVersion, createdAt: masterWorkbooks.createdAt, updatedAt: masterWorkbooks.updatedAt, archivedAt: masterWorkbooks.archivedAt, categoryCode: procurementCategories.code, categoryName: procurementCategories.name })
    .from(masterWorkbooks)
    .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId));
  const pointRows = rowsOf(
    await db.execute(sql`
      select ms.master_workbook_id as id, count(*)::int as n
        from master_rows mr join master_sheets ms on ms.id = mr.sheet_id
       where mr.archived_at is null and ms.archived_at is null and ms.extra_for_vendor_workbook_id is null
         and exists (select 1 from master_columns mc where mc.sheet_id = ms.id and mc.archived_at is null and mc.options->>'adminReview' = 'true')
       group by 1`),
  );
  const points = new Map(pointRows.map((r) => [String(r.id), Number(r.n)]));
  // When each package was last published (for "how long has it been PUBLISHED").
  const publishedAt = new Map(rowsOf(await db.execute(sql`select master_workbook_id as id, max(published_at) as at from schema_versions group by 1`)).map((r) => [String(r.id), r.at ? new Date(r.at as string) : null]));
  const wbRows = await db
    .select({ id: vendorWorkbooks.id, assignmentId: vendorWorkbooks.assignmentId, status: vendorWorkbooks.status, lastActivityAt: vendorWorkbooks.lastActivityAt })
    .from(vendorWorkbooks);
  const assigned = new Map((await db.select({ id: vendorAssignments.id, at: vendorAssignments.assignedAt }).from(vendorAssignments)).map((a) => [a.id, a.at]));
  const wbByAssignment = new Map(wbRows.map((w) => [w.assignmentId, w]));
  // The portal users the Admin assigned to each workbook (not every user of the vendor).
  const assignedUsers = new Map<string, string[]>();
  for (const r of await db.select({ wb: vendorWorkbookUsers.vendorWorkbookId, email: users.email, active: users.isActive }).from(vendorWorkbookUsers).innerJoin(users, eq(users.id, vendorWorkbookUsers.userId))) {
    if (r.active === false) continue;
    const list = assignedUsers.get(r.wb) ?? [];
    list.push(r.email.toLowerCase());
    assignedUsers.set(r.wb, list);
  }
  const answered = new Map(
    rowsOf(
      await db.execute(sql`
        select vs.vendor_workbook_id as id, count(*)::int as n, min(r.created_at) as first_at
          from vendor_responses r join vendor_sheets vs on vs.id = r.vendor_sheet_id
          join master_columns mc on mc.id = r.master_column_id
         where r.value->>'v' is not null and coalesce(mc.options->>'adminReview', '') <> 'true'
         group by 1`),
    ).map((r) => [String(r.id), { n: Number(r.n), first: r.first_at ? new Date(r.first_at as string).toISOString() : null }]),
  );
  // Neon does the counting: one small line per workbook instead of every review cell (about 3,000 rows) on each load.
  // A cell counts when its text is not empty; "Point closed" (any case, surrounding whitespace ignored) is closed, anything else is a comment.
  const closed = new Map<string, number>();
  const commented = new Map<string, number>();
  const lastReview = new Map<string, string>();
  for (const r of rowsOf(
    await db.execute(sql`
      with t as (
        select vs.vendor_workbook_id as id, lower(regexp_replace(r.value->>'v', '^[[:space:]]+|[[:space:]]+$', '', 'g')) as v, r.updated_at as at
          from vendor_responses r join vendor_sheets vs on vs.id = r.vendor_sheet_id
          join master_columns mc on mc.id = r.master_column_id
          join master_rows mr on mr.id = r.master_row_id and mr.introduced_version > 0
         where mc.options->>'adminReview' = 'true' and r.value->>'v' is not null)
      select id, count(*) filter (where v = 'point closed')::int as closed, count(*) filter (where v <> '' and v <> 'point closed')::int as commented, max(at) filter (where v <> '') as at
        from t group by 1`),
  )) {
    const id = String(r.id);
    if (Number(r.closed)) closed.set(id, Number(r.closed));
    if (Number(r.commented)) commented.set(id, Number(r.commented));
    if (r.at) lastReview.set(id, new Date(r.at as string).toISOString());
  }
  const subs = rowsOf(
    await db.execute(sql`
      select distinct on (vendor_workbook_id) vendor_workbook_id as id, round_number as round, submitted_at, reviewed_at
        from submissions order by vendor_workbook_id, round_number desc`),
  );
  const subBy = new Map(subs.map((s) => [String(s.id), s]));
  const reopened = new Map(
    rowsOf(await db.execute(sql`select vendor_workbook_id as id, max(reopened_at) as at from submissions where reopened_at is not null group by 1`)).map((r) => [String(r.id), r.at ? new Date(r.at as string).toISOString() : null]),
  );
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  const files: FlowFile[] = conn.assignments.map((a) => {
    const wb = wbByAssignment.get(a.assignmentId);
    const sub = wb ? subBy.get(wb.id) : undefined;
    return {
      assignmentId: a.assignmentId,
      vendorWorkbookId: wb?.id ?? null,
      packageId: a.packageId,
      vendorId: a.vendorId,
      vendorCode: a.vendorCode,
      vendorName: a.vendorName,
      assignmentStatus: a.status,
      toEmail: a.toEmail?.toLowerCase() ?? null,
      ccEmails: a.ccEmails.map((e) => e.toLowerCase()),
      userEmails: [...new Set(wb ? (assignedUsers.get(wb.id) ?? []) : [])].sort(),
      status: wb?.status ?? 'NOT_STARTED',
      answered: wb ? (answered.get(wb.id)?.n ?? 0) : 0,
      assignedAt: iso(assigned.get(a.assignmentId)),
      firstActivityAt: wb ? (answered.get(wb.id)?.first ?? null) : null,
      lastReviewAt: wb ? (lastReview.get(wb.id) ?? null) : null,
      lastActivityAt: iso(wb?.lastActivityAt),
      lastReopenedAt: wb ? (reopened.get(wb.id) ?? null) : null,
      round: sub ? Number(sub.round) : 0,
      submittedAt: iso(sub?.submitted_at),
      reviewedAt: iso(sub?.reviewed_at),
      closed: wb ? (closed.get(wb.id) ?? 0) : 0,
      commented: wb ? (commented.get(wb.id) ?? 0) : 0,
    };
  });
  const visible = new Set(files.map((f) => f.packageId));
  const list: FlowPackage[] = pkgs
    .filter((p) => !departmentId || visible.has(p.id))
    .map(({ createdAt, updatedAt, archivedAt, ...p }) => {
      // The day the package entered the status it is in now.
      const since = p.status === 'ARCHIVED' ? (archivedAt ?? updatedAt) : p.status === 'PUBLISHED' ? (publishedAt.get(p.id) ?? updatedAt) : p.version === 0 ? createdAt : updatedAt;
      return { ...p, points: points.get(p.id) ?? 0, stateSince: since ? since.toISOString() : null };
    });
  return { packages: list, files };
}
