import { desc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { activityLogs, users, vendors } from '../db/schema/index.js';

export const LOG_VIEW_LIMIT = 100;
export const LOG_RETAIN = 1000;
export type LogScope = 'vendor' | 'all';

export interface LogEntry {
  id: string;
  action: string;
  entityType: string;
  actor: string | null;
  actorRole: string | null;
  vendor: string | null;
  createdAt: string;
}

/** Newest 100 entries. Default scope = actions done by vendor users; 'all' adds Admin and system entries. */
export async function listLogs(db: Database, scope: LogScope): Promise<{ scope: LogScope; limit: number; retained: number; entries: LogEntry[] }> {
  const rows = await db
    .select({ id: activityLogs.id, action: activityLogs.action, entityType: activityLogs.entityType, actor: users.displayName, actorRole: activityLogs.actorRole, vendor: vendors.name, createdAt: activityLogs.createdAt })
    .from(activityLogs)
    .leftJoin(users, eq(users.id, activityLogs.actorUserId))
    .leftJoin(vendors, eq(vendors.id, activityLogs.vendorId))
    .where(scope === 'vendor' ? inArray(activityLogs.actorRole, ['VENDOR_ADMIN', 'VENDOR_MEMBER']) : undefined)
    .orderBy(desc(activityLogs.createdAt), desc(activityLogs.id))
    .limit(LOG_VIEW_LIMIT);
  return { scope, limit: LOG_VIEW_LIMIT, retained: LOG_RETAIN, entries: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) };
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
