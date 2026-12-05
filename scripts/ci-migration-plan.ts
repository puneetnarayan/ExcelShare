/**
 * PLAN-ONLY migration report, used by .github/workflows/db-migration-plan.yml.
 * There is no apply mode in this file: it does not import the Drizzle migrator, and it reads the
 * database inside a READ ONLY transaction. Inputs come from environment variables:
 *   DATABASE_URL_DIRECT  GitHub secret - the DIRECT Neon connection string (never printed)
 *   EXPECTED_ENDPOINT    Neon endpoint id you approved, e.g. ep-cool-darkness-123456
 *   EXPECTED_DATABASE    database name you approved
 * It prints the endpoint, database, existing tables and pending migrations.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { Pool } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import type { Database } from '../server/db/client.js';
import * as schema from '../server/db/schema/index.js';
import { evaluateMigrationTarget, unexpectedExistingTables } from '../server/db/migration-safety.js';
import { inspectReadOnly } from '../server/db/migration-plan.js';

const lines: string[] = [];
const out = (line = '') => {
  console.log(line);
  lines.push(line);
};
function writeSummary(title: string) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, `## ${title}\n\n${lines.map((l) => (l ? `    ${l}` : '')).join('\n')}\n`);
}
const redact = (s: string) => s.replace(/postgres(ql)?:\/\/\S+/gi, '[redacted-url]');

async function main(): Promise<number> {
  const url = process.env.DATABASE_URL_DIRECT;

  // Ask GitHub Actions to mask the password even if a library echoes it (only inside Actions:
  // elsewhere this line would itself print the password).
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
    mode: 'plan',
    confirm: undefined,
  });
  if (!check.ok) {
    out('RESULT: REFUSED - no connection was made.');
    for (const e of check.errors) out(`  - ${e}`);
    writeSummary('Migration PLAN: REFUSED');
    return 1;
  }

  out('Mode:     PLAN ONLY (read-only; this workflow cannot apply migrations)');
  out(`Endpoint: ${check.target.endpoint} (${check.target.host})`);
  out(`Database: ${check.target.database}`);

  const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] };
  const tags = journal.entries.map((e) => e.tag);

  const pool = new Pool({ connectionString: url, max: 1 });
  pool.on('error', () => undefined);
  const db = drizzle({ client: pool, schema }) as unknown as Database;
  try {
    const state = await inspectReadOnly(db, tags);
    out(`Migration history table: ${state.hasMigrationTable ? 'present' : 'does not exist yet'}`);
    out(`Applied:  ${state.appliedCount} of ${tags.length} migrations`);
    out(`Pending:  ${state.pendingTags.length ? state.pendingTags.join(', ') : 'none'}`);
    out(`Existing tables in "public" (${state.publicTables.length}): ${state.publicTables.length ? state.publicTables.join(', ') : 'none'}`);
    const foreign = unexpectedExistingTables(state);
    if (foreign.length) {
      out('');
      out('WARNING: this database already has tables but was never migrated by this project.');
      out('         Confirm it is the database you intend before any later apply.');
    }
    out('');
    out('RESULT: PLAN ONLY - nothing was changed.');
    writeSummary('Migration PLAN: read-only report');
    return 0;
  } catch (e) {
    out('');
    out(`RESULT: FAILED - ${redact(String((e as Error).message))}`);
    const cause = (e as { cause?: { message?: string } }).cause?.message;
    if (cause) out(`  cause: ${redact(cause)}`);
    writeSummary('Migration PLAN: FAILED');
    return 1;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

process.exit(await main());
