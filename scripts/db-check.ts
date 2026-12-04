/**
 * Real connection test: `npm run db:check`.
 * Prints SUCCESS only if a live round-trip to PostgreSQL actually succeeds.
 * Never prints the connection string, user name or password.
 */
import { sql } from 'drizzle-orm';
import { describeDatabaseUrl, getDatabaseUrl, loadLocalEnvFile } from '../server/config/env.js';
import { openDatabase, rowsOf } from '../server/db/client.js';

loadLocalEnvFile();

async function main(): Promise<number> {
  let url: string;
  try {
    url = getDatabaseUrl();
  } catch (e) {
    console.error(`Connection test: NOT RUN - ${(e as Error).message}`);
    return 2;
  }
  const info = describeDatabaseUrl(url);
  console.log(`Target host     : ${info.host}`);
  console.log(`Database        : ${info.database}`);
  console.log(`Endpoint type   : ${info.looksPooled ? 'pooled (-pooler in host)' : 'direct / unknown'} (heuristic, from host name)`);

  const { db, close } = openDatabase();
  try {
    const ping = await db.execute(sql`select current_database() as db, current_setting('server_version') as version`);
    const row = rowsOf<{ db: string; version: string }>(ping)[0]!;
    console.log(`Connection test: SUCCESS (PostgreSQL ${row.version}, database "${row.db}")`);

    const migrations = await db.execute(
      sql`select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
    );
    const present = rowsOf<{ present: boolean }>(migrations)[0]?.present ?? false;
    if (!present) {
      console.log('Migrations      : NOT APPLIED (no drizzle.__drizzle_migrations table). Run: npm run db:migrate');
    } else {
      const applied = await db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
      console.log(`Migrations      : ${rowsOf<{ n: number }>(applied)[0]?.n ?? 0} applied`);
    }
    return 0;
  } catch (e) {
    // Strip anything that looks like a URL before printing.
    // Drizzle wraps driver errors ("Failed query: ..."); the real cause is on `.cause`.
    const root = (e as { cause?: unknown }).cause ?? e;
    const message = String((root as Error).message ?? root).replace(/postgres(ql)?:\/\/\S+/gi, '[redacted-url]');
    console.error(`Connection test: FAILED - ${message}`);
    return 1;
  } finally {
    await close().catch(() => undefined);
  }
}

process.exit(await main());
