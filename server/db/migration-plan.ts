import type { Database } from './client.js';
import { inspectMigrationState, type MigrationState } from './migration-safety.js';

/**
 * Plan-only inspection. Everything runs inside ONE transaction opened with
 * `BEGIN ... READ ONLY`, so PostgreSQL itself rejects any write (INSERT/UPDATE/DELETE/DDL),
 * even if a future change to the queries below tried to make one. Only table names and the
 * migration counter are read; no row data from application tables is touched.
 */
export function inspectReadOnly(db: Database, journalTags: string[]): Promise<MigrationState> {
  return db.transaction((tx) => inspectMigrationState(tx as unknown as Database, journalTags), { accessMode: 'read only' });
}
