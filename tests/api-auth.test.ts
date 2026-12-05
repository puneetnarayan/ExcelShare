import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cookieName } from '../server/auth/cookies.js';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { loadAccessibleVendorWorkbook } from '../server/authz/vendor-access.js';
import { routes } from '../server/routes/index.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let basics: Awaited<ReturnType<typeof seedBasics>>;

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  basics = await seedBasics(db);
});
afterAll(() => t.close());

async function call(path: string, init: { method?: string; body?: unknown; cookie?: string; origin?: string | null; rawBody?: string; contentType?: string } = {}) {
  const method = init.method ?? 'GET';
  const headers = new Headers({ host: 'bhq.example.test', 'x-forwarded-proto': 'https' });
  if (init.cookie) headers.set('cookie', init.cookie);
  if (init.origin !== null && method !== 'GET') headers.set('origin', init.origin ?? ORIGIN);
  const hasBody = init.body !== undefined || init.rawBody !== undefined;
  if (hasBody) headers.set('content-type', init.contentType ?? 'application/json');
  const request = new Request(ORIGIN + path, { method, headers, body: hasBody ? (init.rawBody ?? JSON.stringify(init.body)) : undefined });
  return routes[path]!.handle(request, openDb);
}

async function login(email: string, password: string) {
  const res = await call('/api/auth/login', { method: 'POST', body: { email, password } });
  const setCookie = res.headers.get('set-cookie') ?? '';
  return { res, cookie: setCookie.split(';')[0] ?? '', setCookie };
}

describe('authentication', () => {
  it('logs in, issues a hardened session cookie and never stores the raw token', async () => {
    const { res, cookie, setCookie } = await login('Admin@Example.test', ADMIN_PASSWORD);
    expect(res.status).toBe(200);
    expect(setCookie).toMatch(/^__Host-bhq_session=/);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/Secure/);
    expect(setCookie).toMatch(/SameSite=Lax/);
    expect(setCookie).toMatch(/Path=\//);
    const body = (await res.json()) as { user: { role: string; email: string } };
    expect(body.user.role).toBe('ADMIN');
    expect(JSON.stringify(body)).not.toMatch(/passwordHash|password_hash|scrypt/i);

    const rawToken = cookie.split('=')[1]!;
    const stored = await db.select().from(s.sessions);
    expect(stored.every((r) => r.tokenHash !== rawToken && r.tokenHash.length === 64)).toBe(true);

    const me = await call('/api/auth/me', { cookie });
    expect(me.status).toBe(200);
  });

  it('gives the same generic error for unknown email and wrong password', async () => {
    const a = await login('nobody@example.test', 'whatever-password');
    const b = await login('admin@example.test', 'wrong-password-value');
    expect(a.res.status).toBe(401);
    expect(b.res.status).toBe(401);
    expect(await a.res.json()).toMatchObject({ error: { code: 'invalid_credentials', message: 'Invalid email or password' } });
    expect(await b.res.json()).toMatchObject({ error: { code: 'invalid_credentials', message: 'Invalid email or password' } });
  });

  it('validates input with Zod (422) and rejects non-JSON bodies (415)', async () => {
    const bad = await call('/api/auth/login', { method: 'POST', body: { email: 'not-an-email', password: '' } });
    expect(bad.status).toBe(422);
    const details = ((await bad.json()) as { error: { details: { path: string }[] } }).error.details.map((d) => d.path);
    expect(details).toEqual(expect.arrayContaining(['email', 'password']));
    const wrongType = await call('/api/auth/login', { method: 'POST', rawBody: 'email=a', contentType: 'text/plain' });
    expect(wrongType.status).toBe(415);
  });

  it('rejects state-changing requests from another origin or without Origin (CSRF)', async () => {
    const cross = await call('/api/auth/login', { method: 'POST', body: { email: 'a@b.co', password: 'x' }, origin: 'https://evil.example' });
    expect(cross.status).toBe(403);
    const none = await call('/api/auth/login', { method: 'POST', body: { email: 'a@b.co', password: 'x' }, origin: null });
    expect(none.status).toBe(403);
  });

  it('requires authentication, and logout revokes the server-side session', async () => {
    expect((await call('/api/auth/me')).status).toBe(401);
    const { cookie } = await login('admin@example.test', ADMIN_PASSWORD);
    expect((await call('/api/auth/me', { cookie })).status).toBe(200);
    const out = await call('/api/auth/logout', { method: 'POST', cookie, body: {} });
    expect(out.status).toBe(200);
    expect(out.headers.get('set-cookie')).toMatch(/Max-Age=0/);
    expect((await call('/api/auth/me', { cookie })).status).toBe(401);
  });

  it('rejects expired sessions', async () => {
    const { cookie } = await login('admin@example.test', ADMIN_PASSWORD);
    await db.update(s.sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(isNull(s.sessions.revokedAt));
    expect((await call('/api/auth/me', { cookie })).status).toBe(401);
  });

  it('locks the account temporarily after repeated failures, even for the right password', async () => {
    for (let i = 0; i < 5; i++) await login('user@abb.example.test', 'bad-password-attempt');
    const locked = await login('user@abb.example.test', VENDOR_PASSWORD);
    expect(locked.res.status).toBe(429);
    await db.update(s.users).set({ lockedUntil: null }).where(eq(s.users.email, 'user@abb.example.test'));
    expect((await login('user@abb.example.test', VENDOR_PASSWORD)).res.status).toBe(200);
  });

  it('writes audit records for login outcomes', async () => {
    const rows = await db.select().from(s.activityLogs).where(and(eq(s.activityLogs.entityType, 'user')));
    const actions = new Set(rows.map((r) => r.action));
    expect(actions.has('auth.login_success')).toBe(true);
    expect(actions.has('auth.login_failed')).toBe(true);
    expect(actions.has('auth.login_blocked')).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(ADMIN_PASSWORD);
  });

  it('blocks sign-in and existing sessions when the vendor is suspended', async () => {
    const { cookie } = await login('user@siemens.example.test', VENDOR_PASSWORD);
    expect((await call('/api/auth/me', { cookie })).status).toBe(200);
    await db.update(s.vendors).set({ status: 'SUSPENDED' }).where(eq(s.vendors.id, basics.siemens.id));
    expect((await call('/api/auth/me', { cookie })).status).toBe(401);
    expect((await login('user@siemens.example.test', VENDOR_PASSWORD)).res.status).toBe(401);
    await db.update(s.vendors).set({ status: 'ACTIVE' }).where(eq(s.vendors.id, basics.siemens.id));
  });
});

describe('authorization (enforced on the server)', () => {
  it('lets ADMIN manage vendors and records an audit entry', async () => {
    const { cookie } = await login('admin@example.test', ADMIN_PASSWORD);
    const created = await call('/api/vendors', { method: 'POST', cookie, body: { code: 'honeywell', name: 'Honeywell' } });
    expect(created.status).toBe(201);
    expect(((await created.json()) as { vendor: { code: string } }).vendor.code).toBe('HONEYWELL');
    const dup = await call('/api/vendors', { method: 'POST', cookie, body: { code: 'HONEYWELL', name: 'Again' } });
    expect(dup.status).toBe(409);
    const list = await call('/api/vendors', { cookie });
    expect(list.status).toBe(200);
    const logs = await db.select().from(s.activityLogs).where(eq(s.activityLogs.action, 'vendor.created'));
    expect(logs).toHaveLength(1);
  });

  it('denies vendor roles access to admin endpoints (403) and anonymous users (401)', async () => {
    expect((await call('/api/vendors')).status).toBe(401);
    for (const email of ['user@abb.example.test', 'user@siemens.example.test']) {
      const { cookie } = await login(email, VENDOR_PASSWORD);
      expect((await call('/api/vendors', { cookie })).status).toBe(403);
      expect((await call('/api/vendors', { method: 'POST', cookie, body: { code: 'EVIL', name: 'Evil Vendor' } })).status).toBe(403);
    }
  });

  it('isolates vendors: another vendor\'s workbook is 404, admin may open any', async () => {
    const graph = await seedWorkbookGraph(db, [basics.abb.id, basics.siemens.id]);
    const [abbWb, siemensWb] = graph.workbooks;
    const abbUser = { id: basics.abbUser.id, email: '', displayName: '', role: 'VENDOR_MEMBER' as const, vendor: { id: basics.abb.id, code: 'ABB', name: 'ABB' }, mustChangePassword: false };
    const adminUser = { id: basics.admin.id, email: '', displayName: '', role: 'ADMIN' as const, vendor: null, mustChangePassword: false };

    await expect(loadAccessibleVendorWorkbook(db, abbUser, abbWb!.id)).resolves.toMatchObject({ id: abbWb!.id });
    await expect(loadAccessibleVendorWorkbook(db, abbUser, siemensWb!.id)).rejects.toMatchObject({ status: 404 });
    await expect(loadAccessibleVendorWorkbook(db, abbUser, crypto.randomUUID())).rejects.toMatchObject({ status: 404 });
    await expect(loadAccessibleVendorWorkbook(db, adminUser, siemensWb!.id)).resolves.toMatchObject({ id: siemensWb!.id });
  });

  it('exposes only liveness on /api/health and a real round-trip on /api/health/db', async () => {
    const live = await (await call('/api/health')).json();
    expect(live).toMatchObject({ status: 'ok', database: 'not_checked' });
    const dbRes = await call('/api/health/db');
    expect(dbRes.status).toBe(200);
    expect(await dbRes.json()).toMatchObject({ database: 'connected' });
  });

  it('reports the database as unavailable (503) without leaking driver errors', async () => {
    const broken: OpenDatabase = () => ({
      db: { execute: () => Promise.reject(new Error('connect ECONNREFUSED postgres://u:pw@host/db')) } as unknown as Database,
      close: async () => undefined,
    });
    const res = await routes['/api/health/db']!.handle(new Request(ORIGIN + '/api/health/db'), broken);
    expect(res.status).toBe(503);
    const text = JSON.stringify(await res.json());
    expect(text).toContain('unavailable');
    expect(text).not.toMatch(/ECONNREFUSED|postgres:|pw/);
  });

  it('uses 405 with an Allow header for unsupported methods', async () => {
    const res = await routes['/api/auth/me']!.handle(new Request(ORIGIN + '/api/auth/me', { method: 'DELETE', headers: { origin: ORIGIN, host: 'bhq.example.test' } }), openDb);
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET');
  });
});

void cookieName;

describe('lazy database access', () => {
  it('answers unauthenticated requests without opening the database', async () => {
    let opened = 0;
    const counting: OpenDatabase = () => {
      opened++;
      return openDb();
    };
    const res = await routes['/api/auth/me']!.handle(new Request(ORIGIN + '/api/auth/me'), counting);
    expect(res.status).toBe(401);
    const missing = await routes['/api/vendors']!.handle(new Request(ORIGIN + '/api/vendors'), counting);
    expect(missing.status).toBe(401);
    expect(opened).toBe(0);
  });

  it('returns 503 service_unavailable (no secrets) when DATABASE_URL is missing and the DB is needed', async () => {
    const saved = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const { openDatabase } = await import('../server/db/client.js');
      const res = await routes['/api/health/db']!.handle(new Request(ORIGIN + '/api/health/db'), openDatabase);
      expect(res.status).toBe(503);
      expect(JSON.stringify(await res.json())).toContain('service_unavailable');
    } finally {
      if (saved !== undefined) process.env.DATABASE_URL = saved;
    }
  });
});
