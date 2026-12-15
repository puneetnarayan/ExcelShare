import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { activityLogs, masterWorkbooks, procurementCategories, users, vendors, vendorWorkbooks } from '../db/schema/index.js';
import type { UserRole } from '../../shared/constants.js';
import type { WorkbookLoadInput } from '../../shared/schemas/activity.js';
import { recordActivity } from './audit.js';
import { loadAccessibleVendorWorkbook } from '../authz/vendor-access.js';
import type { SessionUser } from '../../shared/schemas/auth.js';

export const LOG_VIEW_LIMIT = 100;
export const LOG_RETAIN = 1000;
export type LogScope = 'vendor' | 'all';

export interface LogEntry {
  id: string;
  action: string;
  entityType: string;
  actor: string | null;
  actorRole: string | null;
  /** The login id (e-mail) of the user who did it. */
  loginId: string | null;
  vendor: string | null;
  /** For workbook.loaded entries: the file that was opened and how long it took, in seconds. */
  fileName: string | null;
  loadSeconds: number | null;
  /** For workbook.loaded entries: who was looking and whether the tints were shown. */
  loadView: 'admin' | 'vendor' | null;
  loadTints: 'on' | 'off' | null;
  createdAt: string;
}

/** Newest 100 entries. Default scope = actions done by vendor users; 'all' adds Admin and system entries. */
export async function listLogs(db: Database, scope: LogScope, onlyLoads = false, departmentId: string | null = null): Promise<{ scope: LogScope; limit: number; retained: number; entries: LogEntry[] }> {
  const rows = await db
    .select({ id: activityLogs.id, action: activityLogs.action, entityType: activityLogs.entityType, actor: users.displayName, loginId: users.email, actorRole: activityLogs.actorRole, vendor: vendors.name, metadata: activityLogs.metadata, createdAt: activityLogs.createdAt })
    .from(activityLogs)
    .leftJoin(users, eq(users.id, activityLogs.actorUserId))
    .leftJoin(vendors, eq(vendors.id, activityLogs.vendorId))
    .leftJoin(masterWorkbooks, eq(masterWorkbooks.id, activityLogs.masterWorkbookId))
    .leftJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
    .where(and(scope === 'vendor' ? inArray(activityLogs.actorRole, ['VENDOR_ADMIN', 'VENDOR_MEMBER']) : undefined, onlyLoads ? eq(activityLogs.action, 'workbook.loaded') : undefined, departmentId ? or(eq(vendors.departmentId, departmentId), eq(procurementCategories.departmentId, departmentId), eq(users.departmentId, departmentId)) : undefined))
    .orderBy(desc(activityLogs.createdAt), desc(activityLogs.id))
    .limit(LOG_VIEW_LIMIT);
  return { scope, limit: LOG_VIEW_LIMIT, retained: LOG_RETAIN, entries: rows.map(({ metadata, ...r }) => ({ ...r, fileName: typeof metadata?.fileName === 'string' ? metadata.fileName : null, loadSeconds: typeof metadata?.seconds === 'number' ? metadata.seconds : null, loadView: metadata?.view === 'admin' || metadata?.view === 'vendor' ? metadata.view : null, loadTints: metadata?.tints === 'on' || metadata?.tints === 'off' ? metadata.tints : null, createdAt: r.createdAt.toISOString() })) };
}

/**
 * Keeps only the newest LOG_RETAIN audit entries (database function from migration 0007). Safe to call often; it never
 * throws: before the migration is applied the function does not exist and the call is simply skipped.
 */
export async function pruneActivityLogs(db: Database): Promise<number> {
  try {
    const res = (await db.execute(sql`select prune_activity_logs(${LOG_RETAIN}) as removed`)) as unknown as { rows?: { removed?: number }[] } & { removed?: number }[];
    return Number((res.rows?.[0] ?? res[0])?.removed ?? 0);
  } catch {
    return 0;
  }
}

/** Records "workbook.loaded" with the file name and the load time. Returns false when the workbook does not exist. */
export async function recordWorkbookLoad(
  db: Database,
  actor: { id: string; role: UserRole },
  input: WorkbookLoadInput,
  meta: { ipAddress: string | null; userAgent: string | null; requestId: string },
): Promise<boolean> {
  const seconds = Math.round(input.seconds * 10) / 10;
  if (input.kind !== 'vendor') {
    const [row] = await db.select({ code: masterWorkbooks.code, name: masterWorkbooks.name }).from(masterWorkbooks).where(eq(masterWorkbooks.id, input.id)).limit(1);
    if (!row) return false;
    const label = input.kind === 'compare' ? `Compare: ${row.code} ${row.name}` : `${row.code} ${row.name}`;
    await recordActivity(db, { actorUserId: actor.id, actorRole: actor.role, action: 'workbook.loaded', entityType: 'master_workbook', entityId: input.id, masterWorkbookId: input.id, metadata: { fileName: label, seconds, ...(input.view ? { view: input.view } : {}), ...(input.tints ? { tints: input.tints } : {}) }, ...meta });
    return true;
  }
  const [row] = await db.select({ code: vendorWorkbooks.code, name: vendorWorkbooks.name, vendorId: vendorWorkbooks.vendorId, masterId: vendorWorkbooks.masterWorkbookId }).from(vendorWorkbooks).where(eq(vendorWorkbooks.id, input.id)).limit(1);
  if (!row) return false;
  await recordActivity(db, { actorUserId: actor.id, actorRole: actor.role, action: 'workbook.loaded', entityType: 'vendor_workbook', entityId: input.id, vendorId: row.vendorId, masterWorkbookId: row.masterId, vendorWorkbookId: input.id, metadata: { fileName: `${row.code} ${row.name}`, seconds, ...(input.view ? { view: input.view } : {}), ...(input.tints ? { tints: input.tints } : {}) }, ...meta });
  return true;
}

/** A vendor user's own workbook load (404 for someone else's workbook, like every vendor endpoint). */
export async function recordOwnWorkbookLoad(
  db: Database,
  user: SessionUser,
  vendorWorkbookId: string,
  seconds: number,
  tint: { view?: 'admin' | 'vendor' | undefined; tints?: 'on' | 'off' | undefined },
  meta: { ipAddress: string | null; userAgent: string | null; requestId: string },
): Promise<void> {
  const wb = await loadAccessibleVendorWorkbook(db, user, vendorWorkbookId);
  await recordActivity(db, { actorUserId: user.id, actorRole: user.role, action: 'workbook.loaded', entityType: 'vendor_workbook', entityId: wb.id, vendorId: wb.vendorId, masterWorkbookId: wb.masterWorkbookId, vendorWorkbookId: wb.id, metadata: { fileName: `${wb.code} ${wb.name}`, seconds: Math.round(seconds * 10) / 10, ...(tint.view ? { view: tint.view } : {}), ...(tint.tints ? { tints: tint.tints } : {}) }, ...meta });
}
