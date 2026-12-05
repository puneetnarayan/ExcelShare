import type { UserRole } from '../../shared/constants.js';
import type { Database } from '../db/client.js';
import { activityLogs } from '../db/schema/index.js';

export interface ActivityEntry {
  actorUserId?: string | null;
  actorRole?: UserRole | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  vendorId?: string | null;
  masterWorkbookId?: string | null;
  vendorWorkbookId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

/** Appends an audit record. Never put secrets, passwords or tokens in `metadata`. */
export async function recordActivity(db: Database, entry: ActivityEntry): Promise<void> {
  await db.insert(activityLogs).values({
    actorUserId: entry.actorUserId ?? null,
    actorRole: entry.actorRole ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    vendorId: entry.vendorId ?? null,
    masterWorkbookId: entry.masterWorkbookId ?? null,
    vendorWorkbookId: entry.vendorWorkbookId ?? null,
    // Which deployment wrote this record (Preview and Production share one database).
    metadata: { ...(entry.metadata ?? {}), deployEnv: process.env.VERCEL_ENV ?? 'local' },
    ipAddress: entry.ipAddress ?? null,
    userAgent: entry.userAgent?.slice(0, 400) ?? null,
    requestId: entry.requestId ?? null,
  });
}
