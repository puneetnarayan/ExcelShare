import { sql } from 'drizzle-orm';
import { defineRoute, endpoint } from '../http/route.js';

/** Liveness only. Deliberately does NOT claim anything about the database. */
export const healthRoute = defineRoute({
  GET: endpoint({
    policy: 'public',
    handler: async () => ({ status: 'ok', service: 'bhq-vendor-management', database: 'not_checked' }),
  }),
});

/**
 * Real database round-trip. Reports "connected" only if `select 1` actually succeeded;
 * on failure it reports "unavailable" without echoing driver errors (which could contain
 * host or connection details).
 */
export const healthDbRoute = defineRoute({
  GET: endpoint({
    policy: 'public',
    handler: async ({ db }) => {
      try {
        await db.execute(sql`select 1`);
        return { status: 'ok', database: 'connected' };
      } catch {
        return Response.json({ status: 'degraded', database: 'unavailable' }, { status: 503 });
      }
    },
  }),
});
