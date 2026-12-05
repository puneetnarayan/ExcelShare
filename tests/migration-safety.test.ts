import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APPLY_CONFIRMATION, evaluateMigrationTarget, inspectMigrationState, unexpectedExistingTables } from '../server/db/migration-safety.js';

// Built at runtime so the secret scanner does not mistake a fixture for a real credential.
const fakeUrl = (host: string, db = 'appdb') => ['postgresql://', 'someuser', ':', 'not-a-real-pw', '@', host, '/', db].join('');
const DIRECT = 'ep-cool-darkness-123456.ap-southeast-1.aws.neon.tech';
const base = { expectedEndpoint: 'ep-cool-darkness-123456', expectedDatabase: 'appdb', mode: 'plan' as const, confirm: undefined };

describe('evaluateMigrationTarget', () => {
  it('accepts a direct Neon URL that matches what was approved (plan needs no confirmation)', () => {
    const r = evaluateMigrationTarget({ ...base, url: fakeUrl(DIRECT) });
    expect(r).toEqual({ ok: true, target: { host: DIRECT, endpoint: 'ep-cool-darkness-123456', database: 'appdb' } });
  });
  it('apply requires the exact confirmation phrase', () => {
    expect(evaluateMigrationTarget({ ...base, url: fakeUrl(DIRECT), mode: 'apply' }).ok).toBe(false);
    expect(evaluateMigrationTarget({ ...base, url: fakeUrl(DIRECT), mode: 'apply', confirm: 'yes' }).ok).toBe(false);
    expect(evaluateMigrationTarget({ ...base, url: fakeUrl(DIRECT), mode: 'apply', confirm: APPLY_CONFIRMATION }).ok).toBe(true);
  });
  it.each([
    ['missing secret', undefined],
    ['garbage', 'not a url'],
    ['pooled host', fakeUrl('ep-cool-darkness-123456-pooler.ap-southeast-1.aws.neon.tech')],
    ['non-Neon host', fakeUrl('db.example.com')],
    ['different endpoint', fakeUrl('ep-other-endpoint-999999.ap-southeast-1.aws.neon.tech')],
    ['different database', fakeUrl(DIRECT, 'otherdb')],
    ['wrong protocol', 'https://example.neon.tech/appdb'],
  ])('refuses: %s', (_n, url) => {
    expect(evaluateMigrationTarget({ ...base, url }).ok).toBe(false);
  });
  it('requires the approved endpoint and database to be stated', () => {
    expect(evaluateMigrationTarget({ ...base, url: fakeUrl(DIRECT), expectedEndpoint: '' }).ok).toBe(false);
    expect(evaluateMigrationTarget({ ...base, url: fakeUrl(DIRECT), expectedDatabase: undefined }).ok).toBe(false);
  });
  it('never includes the password in any error', () => {
    const r = evaluateMigrationTarget({ ...base, url: fakeUrl('ep-x-1-pooler.c.neon.tech', 'x'), mode: 'apply' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(JSON.stringify(r.errors)).not.toContain('not-a-real-pw');
  });
});

describe('inspectMigrationState (read-only)', () => {
  const tags = (JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] }).entries.map((e) => e.tag);
  it('reports every migration pending on an empty database, and none after they are applied', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    const { migrate } = await import('drizzle-orm/pglite/migrator');
    const client = new PGlite();
    const db = drizzle(client) as never;
    const empty = await inspectMigrationState(db, tags);
    expect(empty).toMatchObject({ appliedCount: 0, hasMigrationTable: false, publicTables: [] });
    expect(empty.pendingTags).toEqual(tags);
    expect(tags).toContain('0002_user_password_lifecycle');

    await migrate(db, { migrationsFolder: './drizzle' });
    const done = await inspectMigrationState(db, tags);
    expect(done.pendingTags).toEqual([]);
    expect(done.appliedCount).toBe(tags.length);
    expect(done.publicTables).toContain('users');
    await client.close();
  });

  it('flags a database that already has foreign tables but was never migrated by this project', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    const client = new PGlite();
    await client.exec('create table somebody_elses_data (id int)');
    const state = await inspectMigrationState(drizzle(client) as never, tags);
    expect(unexpectedExistingTables(state)).toEqual(['somebody_elses_data']);
    await client.close();
  });
});

describe('plan-only workflow', () => {
  const yml = readFileSync('.github/workflows/db-migration-plan.yml', 'utf8');
  // Comments are stripped so that explanatory text cannot trip (or hide from) the code checks.
  const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const script = code('scripts/ci-migration-plan.ts');
  const lib = code('server/db/migration-plan.ts');
  it('is manual-only and never triggers on push, pull_request or a schedule', () => {
    expect(yml).toMatch(/^on:\s*\n\s+workflow_dispatch:/m);
    expect(yml).not.toMatch(/^\s+(push|pull_request|pull_request_target|schedule):/m);
  });
  it('offers only the endpoint and database inputs: no mode, confirm or apply option', () => {
    const inputs = [...yml.matchAll(/^ {6}([a-z_]+):\s*$/gm)].map((m) => m[1]);
    expect(inputs).toEqual(['expected_endpoint', 'expected_database']);
    expect(yml.replace(/^\s*#.*$/gm, '')).not.toMatch(/apply|confirm|allow_existing|migrate:ci/i);
  });
  it('reads the direct URL from the DATABASE_URL_DIRECT secret and passes inputs only via env', () => {
    expect(yml).toContain('secrets.DATABASE_URL_DIRECT');
    expect(yml).not.toMatch(/run:.*\$\{\{\s*inputs\./);
    expect(yml).not.toMatch(/\bsecrets\.DATABASE_URL\b(?!_DIRECT)/);
    expect(yml).toContain('run: npm run db:migration:plan');
  });
  it('has least-privilege permissions and serialises runs', () => {
    expect(yml).toMatch(/permissions:\s*\n\s+contents: read/);
    expect(yml).toMatch(/concurrency:/);
  });
  it('contains no code path that can write: no migrator, no write SQL, read-only transaction', () => {
    for (const src of [script, lib]) {
      expect(src).not.toMatch(/migrator|\bmigrate\s*\(/);
      expect(src).not.toMatch(/\b(insert|update|delete|truncate|drop|alter|create)\s+(into|table|from|schema|type|function|trigger|index)\b/i);
      expect(src).not.toMatch(/\.(insert|update|delete)\(/);
    }
    expect(lib).toContain("accessMode: 'read only'");
    expect(script).toContain('inspectReadOnly');
    expect(script).not.toMatch(/MIGRATION_MODE|CONFIRM|ALLOW_EXISTING/);
  });
  it('does not print the connection string, only a redacted error', () => {
    expect(script).not.toMatch(/console\.log\(\s*(url|process\.env\.DATABASE_URL_DIRECT)/);
    expect(script).not.toMatch(/out\(.*\burl\b/);
    expect(script).toContain('[redacted-url]');
  });
});

describe('inspectReadOnly', () => {
  const tags = (JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] }).entries.map((e) => e.tag);
  it('reports the state without changing anything, and PostgreSQL rejects writes in that transaction', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    const { inspectReadOnly } = await import('../server/db/migration-plan.js');
    const client = new PGlite();
    await client.exec('create table somebody_elses_data (id int)');
    const db = drizzle(client) as never;
    const state = await inspectReadOnly(db, tags);
    expect(state.pendingTags).toEqual(tags);
    expect(state.publicTables).toEqual(['somebody_elses_data']);
    // Nothing was created by the inspection (no drizzle schema, no migration table).
    const after = await client.query<{ n: number }>(`select count(*)::int as n from information_schema.schemata where schema_name = 'drizzle'`);
    expect(after.rows[0]!.n).toBe(0);
    // The same read-only transaction mode really does block a write.
    const { sql } = await import('drizzle-orm');
    await expect(
      (db as { transaction: (fn: (tx: { execute: (q: unknown) => Promise<unknown> }) => Promise<unknown>, cfg: unknown) => Promise<unknown> }).transaction(
        (tx) => tx.execute(sql`create table should_not_exist (id int)`),
        { accessMode: 'read only' },
      ),
    ).rejects.toThrow();
    const exists = await client.query<{ n: number }>(`select count(*)::int as n from information_schema.tables where table_name = 'should_not_exist'`);
    expect(exists.rows[0]!.n).toBe(0);
    await client.close();
  });
});

describe('apply workflow (db-migration-apply.yml)', () => {
  const raw = readFileSync('.github/workflows/db-migration-apply.yml', 'utf8');
  const yml = raw.replace(/^\s*#.*$/gm, '');
  it('is manual-only: no push, pull_request, deployment, workflow_run, release or schedule trigger', () => {
    expect(yml).toMatch(/^on:\s*\n\s+workflow_dispatch:/m);
    const onBlock = yml.slice(yml.indexOf('on:'), yml.indexOf('permissions:'));
    expect(onBlock).not.toMatch(/\b(push|pull_request|pull_request_target|deployment|deployment_status|workflow_run|release|schedule|repository_dispatch|workflow_call|check_run|check_suite)\b/);
  });
  it('requires exactly the endpoint, database and confirmation inputs', () => {
    const inputs = [...yml.matchAll(/^ {6}([a-z_]+):\s*$/gm)].map((m) => m[1]);
    expect(inputs).toEqual(['expected_endpoint', 'expected_database', 'confirm']);
    for (const name of ['expected_endpoint', 'expected_database', 'confirm']) {
      const block = yml.slice(yml.indexOf(`      ${name}:`));
      expect(block.slice(0, block.indexOf('required:') + 20)).toMatch(/required: true/);
    }
    expect(yml).not.toMatch(/allow_existing|ALLOW_EXISTING|ALLOW_POOLED/);
  });
  it('fixes the mode to apply, uses only the DATABASE_URL_DIRECT secret and no input in a shell command', () => {
    expect(yml).toMatch(/MIGRATION_MODE: apply\b/);
    expect(yml).toContain('secrets.DATABASE_URL_DIRECT');
    expect(yml).not.toMatch(/\bsecrets\.(?!DATABASE_URL_DIRECT\b)\w+/);
    expect(yml).not.toMatch(/run:.*\$\{\{\s*(inputs|github\.event)\./);
    expect(yml).toContain('run: npm run db:migrate:ci');
  });
  it('runs in the protected database-migration environment with least privilege and serialised runs', () => {
    expect(yml).toMatch(/environment: database-migration/);
    expect(yml).toMatch(/permissions:\s*\n\s+contents: read/);
    expect(yml).toMatch(/concurrency:[\s\S]*cancel-in-progress: false/);
  });
  it('the read-only plan workflow is unchanged in kind: still separate, still has no apply option', () => {
    const plan = readFileSync('.github/workflows/db-migration-plan.yml', 'utf8').replace(/^\s*#.*$/gm, '');
    expect(plan).not.toMatch(/apply|confirm|MIGRATION_MODE/i);
    expect(plan).toContain('run: npm run db:migration:plan');
  });
});

describe('ci-migrate.ts refusal paths (no database connection is ever opened)', () => {
  const fakeSecret = ['hunter', '2-not-a-real-pw'].join('');
  const urlFor = (host: string, db = 'neondb') => ['postgresql://', 'role', ':', fakeSecret, '@', host, '/', db, '?sslmode=require'].join('');
  const DIRECT_HOST = 'ep-wandering-mouse-123456.ap-southeast-1.aws.neon.tech';
  const run = (env: Record<string, string | undefined>) => {
    const r = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/ci-migrate.ts'], {
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', GITHUB_ACTIONS: 'true', ...Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)) } as NodeJS.ProcessEnv,
      encoding: 'utf8',
      timeout: 60_000,
    });
    // Inside Actions the script emits one `::add-mask::` workflow command, which the runner consumes
    // (it asks GitHub to hide that value everywhere). Everything else must be free of the secret.
    const text = `${r.stdout}\n${r.stderr}`.split('\n').filter((l) => !l.startsWith('::add-mask::')).join('\n');
    return { code: r.status, text };
  };
  const good = { MIGRATION_MODE: 'apply', EXPECTED_ENDPOINT: 'ep-wandering-mouse-123456', EXPECTED_DATABASE: 'neondb', CONFIRM: 'apply-migrations' };

  it.each([
    ['no secret', { ...good, DATABASE_URL_DIRECT: undefined }, /not set/],
    ['pooled host', { ...good, DATABASE_URL_DIRECT: urlFor('ep-wandering-mouse-123456-pooler.ap-southeast-1.aws.neon.tech') }, /POOLED/],
    ['non-Neon host', { ...good, DATABASE_URL_DIRECT: urlFor('db.example.com') }, /not a Neon host/],
    ['endpoint mismatch', { ...good, DATABASE_URL_DIRECT: urlFor(DIRECT_HOST), EXPECTED_ENDPOINT: 'ep-someone-else-999999' }, /Endpoint mismatch/],
    ['database mismatch', { ...good, DATABASE_URL_DIRECT: urlFor(DIRECT_HOST), EXPECTED_DATABASE: 'otherdb' }, /Database mismatch/],
    ['missing confirmation', { ...good, DATABASE_URL_DIRECT: urlFor(DIRECT_HOST), CONFIRM: '' }, /apply-migrations/],
    ['wrong confirmation', { ...good, DATABASE_URL_DIRECT: urlFor(DIRECT_HOST), CONFIRM: 'yes' }, /apply-migrations/],
  ])('refuses and exits non-zero: %s', (_n, env, pattern) => {
    const r = run(env);
    expect(r.code).toBe(1);
    expect(r.text).toContain('RESULT: REFUSED');
    expect(r.text).toMatch(pattern);
    expect(r.text).toContain('no connection was made');
    expect(r.text).not.toContain(fakeSecret);
    expect(r.text).not.toMatch(/postgres(ql)?:\/\//);
  }, 90_000);
});

describe('migrations are applied atomically', () => {
  it('a failing later migration rolls back the earlier ones in the same run (PGlite)', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    const { migrate } = await import('drizzle-orm/pglite/migrator');
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    mkdirSync(join(dir, 'meta'));
    writeFileSync(join(dir, '0000_a.sql'), 'create table first_ok (id int);');
    writeFileSync(join(dir, '0001_b.sql'), 'create table second_bad (id int);--> statement-breakpoint\nselect * from table_that_does_not_exist;');
    writeFileSync(
      join(dir, 'meta', '_journal.json'),
      JSON.stringify({ version: '7', dialect: 'postgresql', entries: [
        { idx: 0, version: '7', when: 1700000000000, tag: '0000_a', breakpoints: true },
        { idx: 1, version: '7', when: 1700000001000, tag: '0001_b', breakpoints: true },
      ] }),
    );
    const client = new PGlite();
    await expect(migrate(drizzle(client) as never, { migrationsFolder: dir })).rejects.toThrow();
    const r = await client.query<{ table_name: string }>(`select table_name from information_schema.tables where table_name in ('first_ok','second_bad')`);
    expect(r.rows).toEqual([]);
    await client.close();
  });
});
