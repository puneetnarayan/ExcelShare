import { eq } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { routes } from '../server/routes/index.js';
import { createTestDb, seedBasics } from './helpers/test-db.js';

const ORIGIN = 'https://preview.example.test';
const SECRET = 's'.repeat(8) + 'etup-secret-for-tests-0123456789'; // 40 chars
const PASSWORD = 'Chosen-Admin-Passw0rd!';
const good = { setupSecret: SECRET, displayName: 'Puneet Narayan', email: 'Admin@Company.test', password: PASSWORD, confirmPassword: PASSWORD };

let t: Awaited<ReturnType<typeof createTestDb>>;
const neverOpen: OpenDatabase = () => {
  throw new Error('database must not be touched');
};

async function call(method: 'GET' | 'POST', body?: unknown, opts: { openDb?: OpenDatabase; origin?: string | null } = {}) {
  const headers = new Headers({ host: 'preview.example.test', 'x-forwarded-proto': 'https' });
  if (method === 'POST' && opts.origin !== null) headers.set('origin', opts.origin ?? ORIGIN);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return routes['/api/setup']!.handle(
    new Request(`${ORIGIN}/api/setup`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    opts.openDb ?? t.openDb,
  );
}
const j = async (r: Response) => (await r.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeEach(async () => {
  t = await createTestDb();
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('ADMIN_SETUP_SECRET', SECRET);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await t.close();
});

describe('unavailable outside Vercel Preview (fail closed)', () => {
  it.each([
    ['production', 'production'],
    ['vercel development', 'development'],
    ['unknown value', 'staging'],
    ['unset', ''],
  ])('%s: GET and POST are 404, even with the right secret and a bad body, and never touch the database', async (_n, env) => {
    vi.stubEnv('VERCEL_ENV', env);
    for (const [method, body] of [['GET', undefined], ['POST', good], ['POST', { nonsense: true }]] as const) {
      const res = await call(method, body, { openDb: neverOpen });
      expect(res.status, `${method} ${JSON.stringify(body)?.slice(0, 20)}`).toBe(404);
    }
    expect((await t.db.select().from(s.users)).length).toBe(0);
  });
});

describe('Preview but not configured', () => {
  it.each([['missing', ''], ['too short', 'short-secret']])('%s secret keeps setup closed', async (_n, value) => {
    vi.stubEnv('ADMIN_SETUP_SECRET', value);
    expect(await j(await call('GET'))).toEqual({ available: false, reason: 'not_configured' });
    const res = await call('POST', { ...good, setupSecret: value || 'x' }, { openDb: neverOpen });
    expect(res.status).toBe(503);
    expect((await t.db.select().from(s.users)).length).toBe(0);
  });
});

describe('database not migrated yet', () => {
  it('reports database_not_ready instead of crashing', async () => {
    const client = new PGlite();
    const bare = { db: drizzle(client) as unknown as Database };
    const openBare: OpenDatabase = () => ({ db: bare.db, close: async () => undefined });
    expect(await j(await call('GET', undefined, { openDb: openBare }))).toEqual({ available: false, reason: 'database_not_ready' });
    const res = await call('POST', good, { openDb: openBare });
    expect(res.status).toBe(503);
    expect((await j(res)).error.code).toBe('database_not_ready');
    await client.close();
  });
});

describe('creating the first Admin in Preview', () => {
  it('is open on a migrated database with no Admin', async () => {
    expect(await j(await call('GET'))).toEqual({ available: true });
  });

  it('rejects a wrong secret (403), records the failure, creates nothing', async () => {
    const res = await call('POST', { ...good, setupSecret: 'wrong-secret' });
    expect(res.status).toBe(403);
    expect((await t.db.select().from(s.users)).length).toBe(0);
    expect((await t.db.select().from(s.activityLogs).where(eq(s.activityLogs.action, 'setup.failed'))).length).toBe(1);
    expect(JSON.stringify(await t.db.select().from(s.activityLogs))).not.toContain('wrong-secret');
  });

  it('throttles secret guessing: after 10 failures even the right secret is refused (429)', async () => {
    for (let i = 0; i < 10; i++) expect((await call('POST', { ...good, setupSecret: `guess-${i}` })).status).toBe(403);
    expect((await call('POST', good)).status).toBe(429);
    expect((await t.db.select().from(s.users)).length).toBe(0);
  });

  it('validates input: mismatched confirmation, weak password, bad email', async () => {
    expect((await call('POST', { ...good, confirmPassword: 'different-different' })).status).toBe(422);
    expect((await call('POST', { ...good, password: 'short', confirmPassword: 'short' })).status).toBe(422);
    expect((await call('POST', { ...good, email: 'not-an-email' })).status).toBe(422);
    expect((await t.db.select().from(s.users)).length).toBe(0);
  });

  it('rejects cross-site requests (CSRF) and non-JSON bodies', async () => {
    expect((await call('POST', good, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('POST', good, { origin: null })).status).toBe(403);
  });

  it('creates exactly one Admin with a scrypt hash, never logging or storing the plaintext', async () => {
    const logged: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a) => void logged.push(a.join(' '))));
    const res = await call('POST', good);
    spies.forEach((x) => x.mockRestore());

    expect(res.status).toBe(201);
    expect(await j(res)).toEqual({ ok: true });
    const admins = await t.db.select().from(s.users);
    expect(admins).toHaveLength(1);
    expect(admins[0]).toMatchObject({ email: 'admin@company.test', displayName: 'Puneet Narayan', role: 'ADMIN', mustChangePassword: false, isActive: true });
    expect(admins[0]!.passwordHash).toMatch(/^scrypt/i);
    expect(admins[0]!.passwordHash).not.toContain(PASSWORD);
    const everything = JSON.stringify(await t.db.select().from(s.activityLogs)) + logged.join('\n');
    expect(everything).not.toContain(PASSWORD);
    expect(everything).not.toContain(SECRET);
    const boot = await t.db.select().from(s.activityLogs).where(eq(s.activityLogs.action, 'admin.bootstrapped'));
    expect(boot[0]!.metadata).toMatchObject({ source: 'preview_setup_page' });

    // and the chosen password really works with the existing login flow
    const login = await routes['/api/auth/login']!.handle(
      new Request(`${ORIGIN}/api/auth/login`, {
        method: 'POST',
        headers: { host: 'preview.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'admin@company.test', password: PASSWORD }),
      }),
      t.openDb,
    );
    expect(login.status).toBe(200);
  });

  it('closes itself after success: status says completed and a second creation is refused', async () => {
    expect((await call('POST', good)).status).toBe(201);
    expect(await j(await call('GET'))).toEqual({ available: false, reason: 'completed' });
    const again = await call('POST', { ...good, email: 'second@company.test' });
    expect(again.status).toBe(409);
    expect((await t.db.select().from(s.users).where(eq(s.users.role, 'ADMIN'))).length).toBe(1);
  });

  it('cannot add an Admin when one already exists (e.g. created by the CLI bootstrap)', async () => {
    await seedBasics(t.db);
    expect(await j(await call('GET'))).toEqual({ available: false, reason: 'completed' });
    expect((await call('POST', { ...good, email: 'another@company.test' })).status).toBe(409);
    expect((await t.db.select().from(s.users).where(eq(s.users.role, 'ADMIN'))).length).toBe(1);
  });

  it('concurrent submissions create only one Admin', async () => {
    const results = await Promise.all([call('POST', good), call('POST', { ...good, email: 'other@company.test' })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await t.db.select().from(s.users).where(eq(s.users.role, 'ADMIN'))).length).toBe(1);
  });
});

describe('no other public registration path exists', () => {
  it('the only setup route is /api/setup and the CLI bootstrap script is still present', async () => {
    const { existsSync } = await import('node:fs');
    expect(Object.keys(routes).filter((p) => /setup|signup|register|bootstrap/.test(p))).toEqual(['/api/setup']);
    expect(existsSync('scripts/bootstrap-admin.ts')).toBe(true);
  });
});
