import { and, eq, gt, sql } from 'drizzle-orm';
import { setupAdminSchema, type SetupStatus } from '../../shared/schemas/setup.js';
import { ConfigError } from '../config/env.js';
import { assertSetupAvailableHere, getSetupGate, secretsMatch } from '../config/setup.js';
import type { Database } from '../db/client.js';
import { activityLogs, users } from '../db/schema/index.js';
import { HttpError, forbidden, tooManyRequests } from '../http/errors.js';
import { defineRoute, endpoint, json } from '../http/route.js';
import { recordActivity } from '../services/audit.js';
import { bootstrapFirstAdmin } from '../services/bootstrap.js';

const MAX_FAILED_ATTEMPTS = 10;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

/** SQLSTATE 42P01 (undefined_table) / 3F000 (invalid_schema_name): migrations have not been applied. */
function isNotMigrated(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; e && typeof e === 'object' && depth < 4; depth++) {
    const code = (e as { code?: string }).code;
    if (code === '42P01' || code === '3F000') return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}
const notReady = () => new HttpError(503, 'database_not_ready', 'The database has not been migrated yet. Apply the migrations first.');

const adminExists = async (db: Database) => (await db.select({ id: users.id }).from(users).where(eq(users.role, 'ADMIN')).limit(1)).length > 0;

/**
 * First-Admin setup (Vercel Preview only).
 *
 * This is deliberately NOT a registration endpoint:
 *  - it does not exist outside Preview (404 before any parsing or database access),
 *  - it requires ADMIN_SETUP_SECRET from the Vercel Preview environment,
 *  - it can create exactly one Admin, ever (bootstrapFirstAdmin refuses once any Admin exists),
 *  - and it is closed again as soon as that Admin exists.
 * Passwords are hashed with the existing scrypt helper and are never stored or logged.
 */
export const setupRoute = defineRoute({
  GET: endpoint({
    policy: 'public',
    precheck: assertSetupAvailableHere,
    handler: async (ctx): Promise<SetupStatus> => {
      // `ctx.db` is read lazily: when setup is not configured the database is never opened.
      if (getSetupGate().state !== 'open') return { available: false, reason: 'not_configured' };
      try {
        return (await adminExists(ctx.db)) ? { available: false, reason: 'completed' } : { available: true };
      } catch (err) {
        if (err instanceof ConfigError) throw err;
        if (isNotMigrated(err)) return { available: false, reason: 'database_not_ready' };
        throw err;
      }
    },
  }),

  POST: endpoint({
    policy: 'public',
    precheck: assertSetupAvailableHere,
    body: setupAdminSchema,
    handler: async (ctx) => {
      const { body, ipAddress, userAgent, requestId } = ctx;
      const gate = getSetupGate();
      if (gate.state !== 'open') throw new HttpError(503, 'setup_not_configured', 'Setup is not configured for this deployment');

      const db = ctx.db;
      try {
        // Throttle guessing of the setup secret.
        const since = new Date(Date.now() - ATTEMPT_WINDOW_MS);
        const [recent] = await db
          .select({ n: sql<number>`count(*)::int` })
          .from(activityLogs)
          .where(and(eq(activityLogs.action, 'setup.failed'), gt(activityLogs.createdAt, since)));
        if ((recent?.n ?? 0) >= MAX_FAILED_ATTEMPTS) throw tooManyRequests('Too many failed setup attempts. Try again in a few minutes.');

        if (!secretsMatch(body.setupSecret, gate.secret)) {
          await recordActivity(db, { action: 'setup.failed', entityType: 'setup', ipAddress, userAgent, requestId });
          throw forbidden('Invalid setup secret');
        }

        const result = await bootstrapFirstAdmin(db, {
          email: body.email,
          displayName: body.displayName,
          password: body.password,
          source: 'preview_setup_page',
        });
        if (!result.created) throw new HttpError(409, 'setup_completed', 'Setup has already been completed');
        return json(201, { ok: true });
      } catch (err) {
        if (isNotMigrated(err)) throw notReady();
        throw err;
      }
    },
  }),
});
