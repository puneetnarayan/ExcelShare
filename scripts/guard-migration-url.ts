/**
 * Runs before `drizzle-kit migrate`. Migrations should use the DIRECT Neon endpoint:
 * pooled (PgBouncer, transaction mode) connections can break DDL/session features.
 * Override deliberately with ALLOW_POOLED_MIGRATIONS=1.
 */
import { describeDatabaseUrl, getDatabaseUrl, loadLocalEnvFile } from '../server/config/env.js';

loadLocalEnvFile();
try {
  const info = describeDatabaseUrl(getDatabaseUrl());
  if (info.looksPooled && process.env.ALLOW_POOLED_MIGRATIONS !== '1') {
    console.error(
      `Refusing to migrate through a pooled endpoint (${info.host}).\n` +
        'Use the DIRECT (non-pooled) Neon connection string for migrations:\n' +
        '  DATABASE_URL="<direct connection string>" npm run db:migrate\n' +
        '(Set ALLOW_POOLED_MIGRATIONS=1 to override.)',
    );
    process.exit(1);
  }
  console.log(`Migrating database "${info.database}" on ${info.host} (${info.looksPooled ? 'pooled - override active' : 'direct'})`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(2);
}
