import { Pool } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { getDatabaseUrl } from '../config/env.js';
import * as schema from './schema/index.js';
import { meterPool } from '../services/usage.js';

/**
 * Driver-agnostic database type. Production uses Neon's WebSocket driver; tests use
 * PGlite. Both satisfy this type, so services never depend on a concrete driver.
 */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface DatabaseHandle {
  db: Database;
  /** Releases the underlying connection(s). Always call in a `finally`. */
  close(): Promise<void>;
}

export type OpenDatabase = () => DatabaseHandle;

/**
 * Opens a database handle for ONE request / script run.
 *
 * Why per-request: the Neon serverless driver's WebSocket `Pool` should be created and
 * closed within a single invocation on serverless platforms. Construction is lazy - no
 * connection is made until the first query - so requests that never touch the database
 * (e.g. unauthenticated 401s) cost nothing.
 *
 * Why this driver: interactive transactions (needed for sync jobs and submissions) are
 * not supported by the stateless HTTP driver (`drizzle-orm/neon-http`).
 *
 * Runtime should use the POOLED Neon connection string (host contains "-pooler").
 */
export function openDatabase(): DatabaseHandle {
  const pool = new Pool({ connectionString: getDatabaseUrl(), max: 1 });
  // Without a listener, an idle-connection error would crash the function process.
  pool.on('error', () => undefined);
  meterPool(pool); // counts the data each query sends back, for the "Network usage by action" page
  const db = drizzle({ client: pool, schema }) as unknown as Database;
  return { db, close: () => pool.end() };
}

/**
 * Extracts rows from `db.execute()` results. The Neon (node-postgres style) and PGlite
 * drivers return `{ rows }`; the shared Database type leaves the result as `unknown`.
 */
export function rowsOf<T>(result: unknown): T[] {
  const rows = (result as { rows?: T[] } | null)?.rows;
  return Array.isArray(rows) ? rows : [];
}

export { schema };
