import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { ADMIN_PASSWORD, createTestDb, seedBasics } from './helpers/test-db.js';

const ORIGIN = 'https://preview.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let basics: Awaited<ReturnType<typeof seedBasics>>;
let cookie: string;

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const method = init.method ?? 'GET';
  const headers = new Headers({ host: 'preview.example.test', 'x-forwarded-proto': 'https', cookie });
  if (method !== 'GET') headers.set('origin', ORIGIN);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  const hit = resolveRoute(new URL(ORIGIN + path).pathname)!;
  return hit.route.handle(new Request(ORIGIN + path, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }), openDb, hit.params);
}
const j = async (r: Response) => (await r.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  basics = await seedBasics(db);
  const res = await resolveRoute('/api/auth/login')!.route.handle(
    new Request(`${ORIGIN}/api/auth/login`, {
      method: 'POST',
      headers: { host: 'preview.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.test', password: ADMIN_PASSWORD }),
    }),
    openDb,
  );
  cookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
});
afterAll(() => t.close());
afterEach(() => vi.unstubAllEnvs());

describe('Preview shares the live database: test records only', () => {
  it('creating: real-looking codes and emails are refused, TEST_ / .test ones are accepted', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const real = await call('/api/admin/vendors', { method: 'POST', body: { code: 'ACME', name: 'Acme Corp' } });
    expect(real.status).toBe(422);
    expect((await j(real)).error.code).toBe('test_records_only');
    expect((await call('/api/admin/categories', { method: 'POST', body: { code: 'PLC', name: 'PLC' } })).status).toBe(422);

    const ok = await call('/api/admin/vendors', { method: 'POST', body: { code: 'test_acme', name: 'TEST Acme' } });
    expect(ok.status).toBe(201);
    const vendorId = (await j(ok)).vendor.id;
    expect((await call('/api/admin/categories', { method: 'POST', body: { code: 'TEST_PLC', name: 'TEST PLC' } })).status).toBe(201);

    const realEmail = await call(`/api/admin/vendors/${vendorId}/users`, { method: 'POST', body: { email: 'person@acme.com', displayName: 'Real Person' } });
    expect(realEmail.status).toBe(422);
    expect((await call(`/api/admin/vendors/${vendorId}/users`, { method: 'POST', body: { email: 'tester@acme.test', displayName: 'Tester One' } })).status).toBe(201);
    expect((await db.select().from(s.vendors).where(eq(s.vendors.code, 'ACME'))).length).toBe(0);
  });

  it('modifying: existing non-test vendors, users and categories cannot be changed or reset', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const [cat] = await db.insert(s.procurementCategories).values({ departmentId: (await db.insert(s.departments).values({ code: 'BHQ', name: 'BHQ' }).onConflictDoNothing().returning())[0]?.id ?? (await db.select().from(s.departments))[0]!.id, code: 'CCTV', name: 'CCTV' }).returning();
    for (const [path, method, body] of [
      [`/api/admin/vendors/${basics.abb.id}`, 'PATCH', { name: 'Hacked' }],
      [`/api/admin/vendors/${basics.abb.id}/users`, 'POST', { email: 'new@abb.test', displayName: 'New Person' }],
      [`/api/admin/users/${basics.abbUser.id}`, 'PATCH', { isActive: false }],
      [`/api/admin/users/${basics.abbUser.id}/reset-password`, 'POST', undefined],
      [`/api/admin/categories/${cat!.id}`, 'PATCH', { status: 'ARCHIVED' }],
    ] as const) {
      const res = await call(path, { method, body });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect((await j(res)).error.code).toBe('test_records_only');
    }
    const [abb] = await db.select().from(s.vendors).where(eq(s.vendors.id, basics.abb.id));
    expect(abb!.name).toBe('ABB');
    expect((await db.select().from(s.users).where(eq(s.users.id, basics.abbUser.id)))[0]!.isActive).toBe(true);
  });

  it('a test user cannot be moved onto a real vendor; reads of real data are still allowed', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const [testUser] = await db.select().from(s.users).where(eq(s.users.email, 'tester@acme.test'));
    expect((await call(`/api/admin/users/${testUser!.id}`, { method: 'PATCH', body: { vendorId: basics.abb.id } })).status).toBe(403);
    expect((await call('/api/admin/vendors')).status).toBe(200);
    expect((await call('/api/admin/dashboard')).status).toBe(200);
  });

  it('is not applied outside Preview (Production behaviour unchanged)', async () => {
    for (const env of ['production', '']) {
      vi.stubEnv('VERCEL_ENV', env);
      const res = await call('/api/admin/vendors', { method: 'POST', body: { code: `REAL${env ? 'P' : 'L'}`, name: 'Real Vendor' } });
      expect(res.status, env || 'unset').toBe(201);
    }
  });

  it('explicit opt-out is possible in Preview and nothing else relaxes the rule', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('PREVIEW_ALLOW_NON_TEST_RECORDS', 'yes');
    expect((await call('/api/admin/vendors', { method: 'POST', body: { code: 'NOPE', name: 'Nope Corp' } })).status).toBe(422);
    vi.stubEnv('PREVIEW_ALLOW_NON_TEST_RECORDS', 'true');
    expect((await call('/api/admin/vendors', { method: 'POST', body: { code: 'ALLOWED', name: 'Allowed Corp' } })).status).toBe(201);
  });

  it('audit records say which deployment wrote them', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    await call('/api/admin/vendors', { method: 'POST', body: { code: 'TEST_AUDIT', name: 'TEST Audit' } });
    const logs = await db.select().from(s.activityLogs).where(eq(s.activityLogs.action, 'vendor.created'));
    expect(logs.some((l) => (l.metadata as { deployEnv?: string }).deployEnv === 'preview')).toBe(true);
  });
});
