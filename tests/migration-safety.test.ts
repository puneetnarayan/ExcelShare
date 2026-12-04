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

describe('workflow file', () => {
  const yml = readFileSync('.github/workflows/db-migrate.yml', 'utf8');
  it('is manual-only and never triggers on push or pull_request', () => {
    expect(yml).toMatch(/^on:\s*\n\s+workflow_dispatch:/m);
    expect(yml).not.toMatch(/^\s+(push|pull_request|pull_request_target|schedule):/m);
  });
  it('reads the direct URL from the DATABASE_URL_DIRECT secret and passes inputs only via env', () => {
    expect(yml).toContain('secrets.DATABASE_URL_DIRECT');
    expect(yml).not.toMatch(/run:.*\$\{\{\s*inputs\./);
    expect(yml).not.toMatch(/\bsecrets\.DATABASE_URL\b(?!_DIRECT)/);
  });
  it('has least-privilege permissions and serialises runs', () => {
    expect(yml).toMatch(/permissions:\s*\n\s+contents: read/);
    expect(yml).toMatch(/concurrency:/);
  });
});
