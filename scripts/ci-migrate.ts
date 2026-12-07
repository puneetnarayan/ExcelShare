/**
 * Manually-triggered migration runner, used by .github/workflows/db-migration-apply.yml (mode is fixed to apply there).
 * The read-only report lives in scripts/ci-migration-plan.ts / db-migration-plan.yml.
 * Inputs come from environment variables (never interpolated into shell commands):
 *   DATABASE_URL_DIRECT  GitHub secret - the DIRECT Neon connection string
 *   MIGRATION_MODE       plan (read-only, default) | apply
 *   EXPECTED_ENDPOINT    Neon endpoint id you approved, e.g. ep-cool-darkness-123456
 *   EXPECTED_DATABASE    database name you approved
 *   CONFIRM              must equal "apply-migrations" for apply
 *   ALLOW_EXISTING_TABLES  "true" to allow applying onto a database that already has tables
 * It prints the target (host + database), what is pending, and a clear SUCCESS/FAILED line.
 * The connection string and password are never printed.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { migrate } from 'drizzle-orm/neon-serverless/migrator';
import { Pool } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import type { Database } from '../server/db/client.js';
import * as schema from '../server/db/schema/index.js';
import { evaluateMigrationTarget, inspectMigrationState, unexpectedExistingTables } from '../server/db/migration-safety.js';

const summaryLines: string[] = [];
const out = (line = '') => {
  console.log(line);
  summaryLines.push(line);
};
function writeSummary(title: string) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, `## ${title}\n\n${summaryLines.map((l) => (l ? `    ${l}` : '')).join('\n')}\n`);
}

const redact = (s: string) => s.replace(/postgres(ql)?:\/\/\S+/gi, '[redacted-url]');

async function main(): Promise<number> {
  const url = process.env.DATABASE_URL_DIRECT;
  const mode = process.env.MIGRATION_MODE === 'apply' ? 'apply' : 'plan';

  // Defence in depth: ask GitHub Actions to mask the password even if a library echoes it.
  // Only inside GitHub Actions: elsewhere this line would itself print the password.
  if (url && process.env.GITHUB_ACTIONS === 'true') {
    try {
      const pw = new URL(url).password;
      if (pw) for (const v of new Set([pw, decodeURIComponent(pw)])) console.log(`::add-mask::${v}`);
    } catch {
      /* validated below */
    }
  }

  const check = evaluateMigrationTarget({
    url,
    expectedEndpoint: process.env.EXPECTED_ENDPOINT,
    expectedDatabase: process.env.EXPECTED_DATABASE,
    mode,
    confirm: process.env.CONFIRM,
  });
  if (!check.ok) {
    out('RESULT: REFUSED - nothing was run, no connection was made.');
    for (const e of check.errors) out(`  - ${e}`);
    writeSummary('Database migration: REFUSED');
    return 1;
  }

  out(`Mode:     ${mode === 'apply' ? 'APPLY migrations' : 'PLAN (read-only)'}`);
  out(`Target:   endpoint ${check.target.endpoint} (${check.target.host})`);
  out(`Database: ${check.target.database}`);

  const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] };
  const tags = journal.entries.map((e) => e.tag);

  const pool = new Pool({ connectionString: url, max: 1 });
  pool.on('error', () => undefined);
  const db = drizzle({ client: pool, schema }) as unknown as Database;
  try {
    const before = await inspectMigrationState(db, tags);
    out(`Applied:  ${before.appliedCount} of ${tags.length} migrations${before.hasMigrationTable ? '' : ' (migration table does not exist yet)'}`);
    out(`Pending:  ${before.pendingTags.length ? before.pendingTags.join(', ') : 'none'}`);
    out(`Existing tables in "public": ${before.publicTables.length ? before.publicTables.join(', ') : 'none'}`);

    if (mode === 'plan') {
      out('');
      out('RESULT: PLAN ONLY - no changes were made. Re-run with mode=apply to apply the pending migrations.');
      writeSummary('Database migration: plan only');
      return 0;
    }

    const unexpected = unexpectedExistingTables(before);
    if (unexpected.length && process.env.ALLOW_EXISTING_TABLES !== 'true') {
      out('');
      out('RESULT: REFUSED - this database already contains tables that were not created by these migrations:');
      out(`  ${unexpected.join(', ')}`);
      out('  It may not be the database you expect. If it is, re-run with allow_existing_tables=true.');
      writeSummary('Database migration: REFUSED');
      return 1;
    }
    if (before.pendingTags.length === 0) {
      out('');
      out('RESULT: SUCCESS - nothing to apply, the database is already up to date.');
      writeSummary('Database migration: already up to date');
      return 0;
    }

    out('');
    out(`About to apply ${before.pendingTags.length} migration(s), in this order, in ONE transaction (all or nothing):`);
    before.pendingTags.forEach((t, i) => out(`  ${i + 1}. ${t}`));
    out('Applying migrations...');
    await migrate(db as never, { migrationsFolder: './drizzle' });

    const after = await inspectMigrationState(db, tags);
    if (after.pendingTags.length !== 0) throw new Error(`Migrations ran but ${after.pendingTags.length} are still pending: ${after.pendingTags.join(', ')}`);
    out(`Applied:  ${after.appliedCount} of ${tags.length} migrations`);
    out(`Tables in "public": ${after.publicTables.length}`);
    out('');
    out(`Tables in "public" now: ${after.publicTables.join(', ')}`);
    out(`RESULT: SUCCESS - applied ${before.pendingTags.join(', ')}.`);
    writeSummary('Database migration: SUCCESS');
    return 0;
  } catch (e) {
    out('');
    out(`RESULT: FAILED - ${redact(String((e as Error).message))}`);
    const cause = (e as { cause?: { message?: string } }).cause?.message;
    if (cause) out(`  cause: ${redact(cause)}`);
    out('  Migrations are applied one at a time; check the database state with mode=plan before retrying.');
    writeSummary('Database migration: FAILED');
    return 1;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

process.exit(await main());
