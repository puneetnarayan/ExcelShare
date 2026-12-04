import { sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { defineRoute, endpoint } from '../http/route.js';

/** Liveness only. Deliberately does NOT claim anything about the database. */
export const healthRoute = defineRoute({
  GET: endpoint({
    policy: 'public',
    handler: async () => ({
      status: 'ok',
      service: 'bhq-vendor-management',
      database: 'not_checked',
    }),
  }),
});

/** The storage figure changes slowly; asking Postgres at most every 30 s keeps status polling cheap. */
const SIZE_CACHE_MS = 30_000;
let sizeCache: { at: number; databaseName: string; sizeBytes: number } | null = null;
/** Test hook. */
export function resetStatusCache(): void {
  sizeCache = null;
}

async function readDatabaseFacts(db: Database): Promise<{ databaseName: string; sizeBytes: number }> {
  if (sizeCache && Date.now() - sizeCache.at < SIZE_CACHE_MS) return sizeCache;
  type Row = { name?: string; size?: string | number };
  // Drivers differ: Neon/pg return { rows }, others return the rows array itself.
  const result = (await db.execute(
    sql`select current_database() as name, pg_database_size(current_database())::bigint as size`,
  )) as unknown as { rows?: Row[] } & Row[];
  const row = result.rows?.[0] ?? result[0];
  const sizeBytes = Number(row?.size);
  if (!row?.name || !Number.isFinite(sizeBytes)) throw new Error('Unexpected storage query result');
  sizeCache = { at: Date.now(), databaseName: row.name, sizeBytes };
  return sizeCache;
}

/**
 * Real database round-trip. Reports "connected" only if `select 1` actually succeeded;
 * on failure it reports "unavailable" without echoing driver errors (which could contain
 * host or connection details).
 *
 * Anonymous callers get the bare status. A signed-in user also gets the time of the check and
 * the database type; only an Admin additionally gets the database name and the real storage
 * size (from PostgreSQL's own statistics). Hosts, endpoints and credentials are never returned.
 */
export const healthDbRoute = defineRoute({
  GET: endpoint({
    policy: 'public',
    handler: async ({ db, auth }) => {
      const checkedAt = new Date().toISOString();
      try {
        await db.execute(sql`select 1`);
      } catch {
        return Response.json({ status: 'degraded', database: 'unavailable', checkedAt }, { status: 503 });
      }
      const body: Record<string, unknown> = {
        status: 'ok',
        database: 'connected',
      };
      if (!auth) return body;
      body.checkedAt = checkedAt;
      body.databaseType = 'PostgreSQL';
      if (auth.user.role === 'ADMIN') {
        try {
          const facts = await readDatabaseFacts(db);
          body.databaseName = facts.databaseName;
          body.storageUsedBytes = facts.sizeBytes;
        } catch {
          body.storageUsedBytes = null; // connected, but the size could not be read
        }
      }
      return body;
    },
  }),
});
