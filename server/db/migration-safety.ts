import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { rowsOf } from './client.js';
import { describeDatabaseUrl } from '../config/env.js';

export const APPLY_CONFIRMATION = 'apply-migrations';

export interface MigrationTargetInput {
  /** The connection string from the DATABASE_URL_DIRECT secret (never printed). */
  url: string | undefined;
  /** What the operator says the target is: Neon endpoint id, e.g. ep-cool-darkness-123456. */
  expectedEndpoint: string | undefined;
  expectedDatabase: string | undefined;
  mode: 'plan' | 'apply';
  confirm: string | undefined;
}

export interface MigrationTarget {
  host: string;
  endpoint: string;
  database: string;
}

/**
 * Pure safety checks that run BEFORE any connection is opened. Returns the non-secret
 * description of the target, or the list of reasons it must not proceed.
 * The password is never part of the result or of any error message.
 */
export function evaluateMigrationTarget(
  input: MigrationTargetInput,
): { ok: true; target: MigrationTarget } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!input.url) return { ok: false, errors: ['The DATABASE_URL_DIRECT secret is not set (or is empty).'] };

  let info: ReturnType<typeof describeDatabaseUrl>;
  let protocol: string;
  try {
    info = describeDatabaseUrl(input.url);
    protocol = new URL(input.url).protocol;
  } catch {
    return { ok: false, errors: ['DATABASE_URL_DIRECT is not a valid connection URL.'] };
  }
  if (protocol !== 'postgres:' && protocol !== 'postgresql:') errors.push('DATABASE_URL_DIRECT must be a postgres:// or postgresql:// URL.');
  if (!info.host.endsWith('.neon.tech')) errors.push(`Host "${info.host}" is not a Neon host (*.neon.tech).`);
  if (info.looksPooled) errors.push(`Host "${info.host}" is a POOLED endpoint. Migrations must use the DIRECT connection string.`);
  if (!info.database) errors.push('The connection URL has no database name.');

  const endpoint = info.host.split('.')[0] ?? '';
  const expectedEndpoint = input.expectedEndpoint?.trim();
  const expectedDatabase = input.expectedDatabase?.trim();
  if (!expectedEndpoint) errors.push('expected_endpoint is required (the Neon endpoint id you approved, e.g. ep-cool-darkness-123456).');
  else if (expectedEndpoint !== endpoint) errors.push(`Endpoint mismatch: the secret points to "${endpoint}" but you approved "${expectedEndpoint}". Nothing was run.`);
  if (!expectedDatabase) errors.push('expected_database is required.');
  else if (expectedDatabase !== info.database) errors.push(`Database mismatch: the secret points to "${info.database}" but you approved "${expectedDatabase}". Nothing was run.`);

  if (input.mode === 'apply' && input.confirm?.trim() !== APPLY_CONFIRMATION) {
    errors.push(`Applying migrations requires the confirm input to be exactly "${APPLY_CONFIRMATION}".`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, target: { host: info.host, endpoint, database: info.database } };
}

export interface MigrationState {
  /** Rows in drizzle.__drizzle_migrations (0 when the table does not exist). */
  appliedCount: number;
  hasMigrationTable: boolean;
  /** Tables in the public schema (names only, no data is read). */
  publicTables: string[];
  pendingTags: string[];
}

/** Read-only look at the target database: which migrations are pending, what already exists. */
export async function inspectMigrationState(db: Database, journalTags: string[]): Promise<MigrationState> {
  const tables = rowsOf<{ table_schema: string; table_name: string }>(
    await db.execute(sql`select table_schema, table_name from information_schema.tables where table_type = 'BASE TABLE' and table_schema in ('public', 'drizzle') order by 1, 2`),
  );
  const hasMigrationTable = tables.some((t) => t.table_schema === 'drizzle' && t.table_name === '__drizzle_migrations');
  const publicTables = tables.filter((t) => t.table_schema === 'public').map((t) => t.table_name);
  let appliedCount = 0;
  if (hasMigrationTable) {
    const [row] = rowsOf<{ n: number | string }>(await db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`));
    appliedCount = Number(row?.n ?? 0);
  }
  return { appliedCount, hasMigrationTable, publicTables, pendingTags: journalTags.slice(appliedCount) };
}

/**
 * Apply-time safeguard: a database that already has tables but was never migrated by this
 * project is NOT the database we expect. Refuse unless the operator explicitly allows it.
 */
export function unexpectedExistingTables(state: MigrationState): string[] {
  return !state.hasMigrationTable && state.publicTables.length > 0 ? state.publicTables : [];
}
