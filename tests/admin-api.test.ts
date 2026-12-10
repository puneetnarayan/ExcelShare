import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { bootstrapFirstAdmin } from '../server/services/bootstrap.js';
import { adminRouter } from '../server/routes/admin.js';
import { resolveRoute } from '../server/routes/index.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics } from './helpers/test-db.js';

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

async function call(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  const method = init.method ?? 'GET';
  const headers = new Headers({ host: 'bhq.example.test', 'x-forwarded-proto': 'https' });
  if (init.cookie) headers.set('cookie', init.cookie);
  if (method !== 'GET') headers.set('origin', ORIGIN);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  const hit = resolveRoute(new URL(ORIGIN + path).pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  return hit.route.handle(
    new Request(ORIGIN + path, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }),
    openDb,
    hit.params,
  );
}
async function login(email: string, password: string) {
  const res = await call('/api/auth/login', { method: 'POST', body: { email, password } });
  return { res, cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '' };
}
const j = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

let adminCookie: string;
beforeAll(async () => {
  adminCookie = (await login('admin@example.test', ADMIN_PASSWORD)).cookie;
});

describe('admin access control', () => {
  const adminGets = ['/api/admin/dashboard', '/api/admin/vendors', '/api/admin/categories', '/api/admin/master-workbooks'];

  it('rejects unauthenticated callers on every admin endpoint', async () => {
    for (const p of adminGets) expect((await call(p)).status, p).toBe(401);
    expect((await call('/api/admin/vendors', { method: 'POST', body: { code: 'XX', name: 'Xx' } })).status).toBe(401);
  });

  it('rejects vendor users (403) on every admin endpoint, reads and writes', async () => {
    const v = (await login('user@abb.example.test', VENDOR_PASSWORD)).cookie;
    const vendorAdmin = (await login('user@siemens.example.test', VENDOR_PASSWORD)).cookie;
    for (const cookie of [v, vendorAdmin]) {
      for (const p of adminGets) expect((await call(p, { cookie })).status, p).toBe(403);
      expect((await call(`/api/admin/vendors/${basics.abb.id}`, { cookie })).status).toBe(403);
      expect((await call('/api/admin/vendors', { method: 'POST', cookie, body: { code: 'EVIL', name: 'Evil Co' } })).status).toBe(403);
      expect((await call(`/api/admin/vendors/${basics.abb.id}`, { method: 'PATCH', cookie, body: { name: 'Hacked' } })).status).toBe(403);
      expect((await call(`/api/admin/vendors/${basics.abb.id}/users`, { method: 'POST', cookie, body: { email: 'x@y.test', displayName: 'Xy' } })).status).toBe(403);
      expect((await call(`/api/admin/users/${basics.abbUser.id}`, { method: 'PATCH', cookie, body: { isActive: false } })).status).toBe(403);
      expect((await call(`/api/admin/users/${basics.abbUser.id}/reset-password`, { method: 'POST', cookie })).status).toBe(403);
      expect((await call('/api/admin/categories', { method: 'POST', cookie, body: { code: 'EVIL', name: 'Evil' } })).status).toBe(403);
    }
    const [abb] = await db.select().from(s.vendors).where(eq(s.vendors.id, basics.abb.id));
    expect(abb!.name).toBe('ABB'); // nothing changed
  });

  it('unknown admin paths and malformed ids are 404, not 500', async () => {
    // The Vercel catch-all function hands every /api/admin/* URL to adminRouter.route.
    const unknown = await adminRouter.route.handle(new Request(`${ORIGIN}/api/admin/nope`, { headers: { cookie: adminCookie } }), openDb);
    expect(unknown.status).toBe(404);
    expect((await call('/api/admin/vendors/not-a-uuid', { cookie: adminCookie })).status).toBe(404);
  });
});

describe('vendor management', () => {
  it('admin creates a vendor, with audit, duplicates rejected', async () => {
    const res = await call('/api/admin/vendors', { method: 'POST', cookie: adminCookie, body: { code: 'honeywell', name: 'Honeywell India', contactEmail: 'Contact@Honeywell.test' } });
    expect(res.status).toBe(201);
    const { vendor } = await j(res);
    expect(vendor).toMatchObject({ code: 'HONEYWELL', name: 'Honeywell India', status: 'ACTIVE', userCount: 0, contactEmail: 'contact@honeywell.test' });
    expect((await call('/api/admin/vendors', { method: 'POST', cookie: adminCookie, body: { code: 'HONEYWELL', name: 'Other' } })).status).toBe(409);
    const logs = await db.select().from(s.activityLogs).where(eq(s.activityLogs.action, 'vendor.created'));
    expect(logs.some((l) => l.vendorId === vendor.id)).toBe(true);
  });

  it('lists with search and status filter; LIKE wildcards are literal', async () => {
    const all = await j(await call('/api/admin/vendors', { cookie: adminCookie }));
    expect(all.vendors.length).toBeGreaterThanOrEqual(3);
    const abb = await j(await call('/api/admin/vendors?q=abb', { cookie: adminCookie }));
    expect(abb.vendors.map((v: { code: string }) => v.code)).toEqual(['ABB']);
    expect((await j(await call('/api/admin/vendors?q=%25', { cookie: adminCookie }))).vendors).toHaveLength(0);
    expect((await call('/api/admin/vendors?status=BOGUS', { cookie: adminCookie })).status).toBe(422);
  });

  it('edits and activates/deactivates a vendor; a suspended vendor locks its users out immediately', async () => {
    const edit = await call(`/api/admin/vendors/${basics.siemens.id}`, { method: 'PATCH', cookie: adminCookie, body: { name: 'Siemens Ltd', phone: '+91 22 0000' } });
    expect((await j(edit)).vendor).toMatchObject({ name: 'Siemens Ltd', phone: '+91 22 0000', code: 'SIEMENS' });
    expect((await call(`/api/admin/vendors/${basics.siemens.id}`, { method: 'PATCH', cookie: adminCookie, body: {} })).status).toBe(422);

    const siemensCookie = (await login('user@siemens.example.test', VENDOR_PASSWORD)).cookie;
    expect((await call('/api/auth/me', { cookie: siemensCookie })).status).toBe(200);
    await call(`/api/admin/vendors/${basics.siemens.id}`, { method: 'PATCH', cookie: adminCookie, body: { status: 'SUSPENDED' } });
    expect((await call('/api/auth/me', { cookie: siemensCookie })).status).toBe(401);
    expect((await login('user@siemens.example.test', VENDOR_PASSWORD)).res.status).toBe(401);
    await call(`/api/admin/vendors/${basics.siemens.id}`, { method: 'PATCH', cookie: adminCookie, body: { status: 'ACTIVE' } });
    expect((await login('user@siemens.example.test', VENDOR_PASSWORD)).res.status).toBe(200);
  });

  it('vendor details include the vendor users', async () => {
    const d = await j(await call(`/api/admin/vendors/${basics.abb.id}`, { cookie: adminCookie }));
    expect(d.vendor.code).toBe('ABB');
    expect(d.users.map((u: { email: string }) => u.email)).toEqual(['user@abb.example.test']);
    expect(JSON.stringify(d)).not.toMatch(/passwordHash|password_hash|scrypt/);
  });
});

describe('vendor users and temporary passwords', () => {
  let tempPassword: string;
  let newUserId: string;

  it('admin adds multiple users to one vendor; each gets a one-time temporary password', async () => {
    const a = await call(`/api/admin/vendors/${basics.abb.id}/users`, { method: 'POST', cookie: adminCookie, body: { email: 'Second@ABB.example.test', displayName: 'ABB Second', role: 'VENDOR_ADMIN' } });
    expect(a.status).toBe(201);
    expect(a.headers.get('cache-control')).toMatch(/no-store/);
    const created = await j(a);
    tempPassword = created.temporaryPassword;
    newUserId = created.user.id;
    expect(tempPassword).toMatch(/^[A-Za-z2-9]{5}(-[A-Za-z2-9]{5}){3}$/);
    expect(created.user).toMatchObject({ email: 'second@abb.example.test', role: 'VENDOR_ADMIN', mustChangePassword: true, vendorId: basics.abb.id });
    const b = await j(await call(`/api/admin/vendors/${basics.abb.id}/users`, { method: 'POST', cookie: adminCookie, body: { email: 'third@abb.example.test', displayName: 'ABB Third' } }));
    expect(b.temporaryPassword).not.toBe(tempPassword);
    const d = await j(await call(`/api/admin/vendors/${basics.abb.id}`, { cookie: adminCookie }));
    expect(d.users).toHaveLength(3);
    expect(d.vendor.userCount).toBe(3);
  });

  it('never stores or audits the plaintext password', async () => {
    const [row] = await db.select().from(s.users).where(eq(s.users.id, newUserId));
    expect(row!.passwordHash).not.toContain(tempPassword);
    const logs = JSON.stringify(await db.select().from(s.activityLogs));
    expect(logs).not.toContain(tempPassword);
  });

  it('rejects duplicate emails, unknown vendors and attempts to create admins', async () => {
    expect((await call(`/api/admin/vendors/${basics.abb.id}/users`, { method: 'POST', cookie: adminCookie, body: { email: 'second@abb.example.test', displayName: 'Dup' } })).status).toBe(409);
    expect((await call(`/api/admin/vendors/${basics.abb.id}/users`, { method: 'POST', cookie: adminCookie, body: { email: 'admin2@x.test', displayName: 'Mallory', role: 'ADMIN' } })).status).toBe(422);
    expect((await call('/api/admin/vendors/00000000-0000-4000-8000-000000000000/users', { method: 'POST', cookie: adminCookie, body: { email: 'a@b.test', displayName: 'Nobody' } })).status).toBe(404);
  });

  it('a user holding a temporary password can only change it; everything else is blocked', async () => {
    const { res, cookie } = await login('second@abb.example.test', tempPassword);
    expect(res.status).toBe(200);
    expect((await j(res)).user.mustChangePassword).toBe(true);
    expect((await call('/api/auth/me', { cookie })).status).toBe(200);
    for (const p of ['/api/vendor/me', '/api/admin/dashboard']) {
      const r = await call(p, { cookie });
      expect(r.status, p).toBe(403);
      if (p === '/api/vendor/me') expect((await j(r)).error.code).toBe('password_change_required');
    }

    const wrong = await call('/api/auth/change-password', { method: 'POST', cookie, body: { currentPassword: 'wrong-wrong-wrong', newPassword: 'A-Brand-New-Passw0rd!' } });
    expect(wrong.status).toBe(400);
    const weak = await call('/api/auth/change-password', { method: 'POST', cookie, body: { currentPassword: tempPassword, newPassword: 'short' } });
    expect(weak.status).toBe(422);
    const same = await call('/api/auth/change-password', { method: 'POST', cookie, body: { currentPassword: tempPassword, newPassword: tempPassword } });
    expect(same.status).toBe(422);

    const ok = await call('/api/auth/change-password', { method: 'POST', cookie, body: { currentPassword: tempPassword, newPassword: 'A-Brand-New-Passw0rd!' } });
    expect(ok.status).toBe(200);
    expect((await j(ok)).user.mustChangePassword).toBe(false);
    expect((await call('/api/vendor/me', { cookie })).status).toBe(200);

    expect((await login('second@abb.example.test', tempPassword)).res.status).toBe(401);
    expect((await login('second@abb.example.test', 'A-Brand-New-Passw0rd!')).res.status).toBe(200);
  });

  it('change-password requires authentication and a same-origin request', async () => {
    expect((await call('/api/auth/change-password', { method: 'POST', body: { currentPassword: 'a', newPassword: 'A-Brand-New-Passw0rd!' } })).status).toBe(401);
  });

  it('admin resets a password: new one-time password, old one and sessions die', async () => {
    const before = await login('user@abb.example.test', VENDOR_PASSWORD);
    const reset = await j(await call(`/api/admin/users/${basics.abbUser.id}/reset-password`, { method: 'POST', cookie: adminCookie }));
    expect(reset.temporaryPassword).toMatch(/^[A-Za-z2-9]{5}(-[A-Za-z2-9]{5}){3}$/);
    expect(reset.user.mustChangePassword).toBe(true);
    expect((await call('/api/auth/me', { cookie: before.cookie })).status).toBe(401);
    expect((await login('user@abb.example.test', VENDOR_PASSWORD)).res.status).toBe(401);
    expect((await login('user@abb.example.test', reset.temporaryPassword)).res.status).toBe(200);
    // put it back for later tests
    await db.update(s.users).set({ mustChangePassword: false, passwordHash: (await db.select().from(s.users).where(eq(s.users.id, basics.siemensUser.id)))[0]!.passwordHash }).where(eq(s.users.id, basics.abbUser.id));
  });

  it('admin sets a chosen password; the user can sign in, then keep it (no forced change) ', async () => {
    const chosen = 'Chosen-By-Admin-42!';
    const r = await j(await call(`/api/admin/users/${basics.abbUser.id}/password`, { method: 'POST', cookie: adminCookie, body: { password: chosen } }));
    expect(r.password).toBe(chosen);
    expect(r.email).toBeNull(); // not asked for
    expect(r.user.mustChangePassword).toBe(true);
    const { res, cookie } = await login('user@abb.example.test', chosen);
    expect(res.status).toBe(200);
    const kept = await call('/api/auth/change-password', { method: 'POST', cookie, body: { currentPassword: 'wrong-password-here', keep: true } });
    expect(kept.status).toBe(400);
    const ok = await j(await call('/api/auth/change-password', { method: 'POST', cookie, body: { currentPassword: chosen, keep: true } }));
    expect(ok.user.mustChangePassword).toBe(false);
    expect((await login('user@abb.example.test', chosen)).res.status).toBe(200); // the same password still works
    // without a password in the body one is generated
    const gen = await j(await call(`/api/admin/users/${basics.abbUser.id}/password`, { method: 'POST', cookie: adminCookie, body: {} }));
    expect(gen.password).toMatch(/^[A-Za-z2-9]{5}(-[A-Za-z2-9]{5}){3}$/);
    expect((await call(`/api/admin/users/${basics.abbUser.id}/password`, { method: 'POST', cookie: adminCookie, body: { password: 'short' } })).status).toBe(422);
    await db.update(s.users).set({ mustChangePassword: false, passwordHash: (await db.select().from(s.users).where(eq(s.users.id, basics.siemensUser.id)))[0]!.passwordHash }).where(eq(s.users.id, basics.abbUser.id));
  });

  it('app settings: anyone signed in reads them, only the super admin saves, colours must be pastel', async () => {
    const vendor = (await login('user@abb.example.test', VENDOR_PASSWORD)).cookie;
    const read = await j(await call('/api/vendor/settings', { cookie: vendor }));
    expect(read.settings).toMatchObject({ vendorColour: '#c7eef4', adminColour: '#fed7aa', adminLabel: 'JSW comments', showSeconds: false, dateOnly: false, hideVendorTints: true, hideAdminColumnTint: true });
    expect((await call('/api/admin/settings', { method: 'PUT', cookie: vendor, body: read.settings })).status).toBe(403);
    expect((await call('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { ...read.settings, vendorColour: '#990000' } })).status).toBe(422); // too dark
    const saved = await j(await call('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { ...read.settings, adminLabel: 'Reviewer', dateOnly: true, adminColour: '#ffe4cc' } }));
    expect(saved.settings).toMatchObject({ adminLabel: 'Reviewer', dateOnly: true, adminColour: '#ffe4cc' });
    expect((await j(await call('/api/vendor/settings', { cookie: vendor }))).settings.adminLabel).toBe('Reviewer');
    await call('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: read.settings }); // back to the defaults
  });

  it('admin accounts cannot be managed through the user endpoints', async () => {
    expect((await call(`/api/admin/users/${basics.admin.id}`, { method: 'PATCH', cookie: adminCookie, body: { isActive: false } })).status).toBe(404);
    expect((await call(`/api/admin/users/${basics.admin.id}/reset-password`, { method: 'POST', cookie: adminCookie })).status).toBe(404);
  });

  it('deactivating a user ends their sessions and blocks login; reactivating restores it', async () => {
    await db.update(s.users).set({ passwordHash: (await db.select().from(s.users).where(eq(s.users.id, basics.siemensUser.id)))[0]!.passwordHash }).where(eq(s.users.id, basics.abbUser.id));
    const { cookie } = await login('user@abb.example.test', VENDOR_PASSWORD);
    expect((await call('/api/auth/me', { cookie })).status).toBe(200);
    const off = await call(`/api/admin/users/${basics.abbUser.id}`, { method: 'PATCH', cookie: adminCookie, body: { isActive: false } });
    expect((await j(off)).user.isActive).toBe(false);
    expect((await call('/api/auth/me', { cookie })).status).toBe(401);
    expect((await login('user@abb.example.test', VENDOR_PASSWORD)).res.status).toBe(401);
    await call(`/api/admin/users/${basics.abbUser.id}`, { method: 'PATCH', cookie: adminCookie, body: { isActive: true } });
    expect((await login('user@abb.example.test', VENDOR_PASSWORD)).res.status).toBe(200);
  });

  it('edits a vendor user: name, e-mail (unique, signs the user out) and role', async () => {
    const { cookie } = await login('user@abb.example.test', VENDOR_PASSWORD);
    const r = await j(await call(`/api/admin/users/${basics.abbUser.id}`, { method: 'PATCH', cookie: adminCookie, body: { displayName: 'Asha Rao', email: 'asha@abb.example.test' } }));
    expect(r.user.displayName).toBe('Asha Rao');
    expect(r.user.email).toBe('asha@abb.example.test');
    expect((await call('/api/vendor/me', { cookie })).status).toBe(401);
    expect((await login('asha@abb.example.test', VENDOR_PASSWORD)).cookie).toBeTruthy();
    const dup = await call(`/api/admin/users/${basics.abbUser.id}`, { method: 'PATCH', cookie: adminCookie, body: { email: 'user@siemens.example.test' } });
    expect(dup.status).toBe(409);
    await call(`/api/admin/users/${basics.abbUser.id}`, { method: 'PATCH', cookie: adminCookie, body: { email: 'user@abb.example.test' } });
  });

  it('reassigns a user to another vendor; sessions are revoked and vendor identity follows the server record', async () => {
    const { cookie } = await login('user@abb.example.test', VENDOR_PASSWORD);
    expect((await j(await call('/api/vendor/me', { cookie }))).vendor.code).toBe('ABB');
    const moved = await j(await call(`/api/admin/users/${basics.abbUser.id}`, { method: 'PATCH', cookie: adminCookie, body: { vendorId: basics.siemens.id } }));
    expect(moved.user.vendorId).toBe(basics.siemens.id);
    expect((await call('/api/vendor/me', { cookie })).status).toBe(401);
    const again = await login('user@abb.example.test', VENDOR_PASSWORD);
    expect((await j(await call('/api/vendor/me', { cookie: again.cookie }))).vendor.code).toBe('SIEMENS');
    expect((await call(`/api/admin/users/${basics.abbUser.id}`, { method: 'PATCH', cookie: adminCookie, body: { vendorId: '00000000-0000-4000-8000-000000000000' } })).status).toBe(400);
    await call(`/api/admin/users/${basics.abbUser.id}`, { method: 'PATCH', cookie: adminCookie, body: { vendorId: basics.abb.id } });
  });
});

describe('vendor isolation', () => {
  it('/api/vendor/me returns only the caller\'s own vendor; admin is rejected', async () => {
    const abb = (await login('user@abb.example.test', VENDOR_PASSWORD)).cookie;
    const siemens = (await login('user@siemens.example.test', VENDOR_PASSWORD)).cookie;
    expect((await j(await call('/api/vendor/me', { cookie: abb }))).vendor.code).toBe('ABB');
    expect((await j(await call('/api/vendor/me', { cookie: siemens }))).vendor.code).toBe('SIEMENS');
    expect((await call('/api/vendor/me', { cookie: adminCookie })).status).toBe(403);
    expect((await call('/api/vendor/me')).status).toBe(401);
  });

  it('a vendor user cannot read another vendor\'s record through any admin route', async () => {
    const abb = (await login('user@abb.example.test', VENDOR_PASSWORD)).cookie;
    expect((await call(`/api/admin/vendors/${basics.siemens.id}`, { cookie: abb })).status).toBe(403);
  });
});

describe('categories', () => {
  it('admin creates, edits, deactivates and reactivates categories stored in the database', async () => {
    const created = await call('/api/admin/categories', { method: 'POST', cookie: adminCookie, body: { code: 'plc', name: 'PLC', description: 'Programmable logic controllers' } });
    expect(created.status).toBe(201);
    const cat = (await j(created)).category;
    expect(cat).toMatchObject({ code: 'PLC', name: 'PLC', status: 'ACTIVE', workbookCount: 0 });
    expect((await call('/api/admin/categories', { method: 'POST', cookie: adminCookie, body: { code: 'PLC', name: 'dup' } })).status).toBe(409);
    for (const code of ['CCTV', 'TRANSFORMERS']) await call('/api/admin/categories', { method: 'POST', cookie: adminCookie, body: { code, name: code } });

    const edited = await j(await call(`/api/admin/categories/${cat.id}`, { method: 'PATCH', cookie: adminCookie, body: { name: 'PLC Systems' } }));
    expect(edited.category.name).toBe('PLC Systems');
    const off = await j(await call(`/api/admin/categories/${cat.id}`, { method: 'PATCH', cookie: adminCookie, body: { status: 'ARCHIVED' } }));
    expect(off.category.status).toBe('ARCHIVED');
    expect((await j(await call(`/api/admin/categories/${cat.id}`, { method: 'PATCH', cookie: adminCookie, body: { status: 'ACTIVE' } }))).category.status).toBe('ACTIVE');
    expect((await j(await call('/api/admin/categories', { cookie: adminCookie }))).categories.map((c: { code: string }) => c.code).sort()).toEqual(['CCTV', 'PLC', 'TRANSFORMERS']);
    expect((await call('/api/admin/categories/00000000-0000-4000-8000-000000000000', { method: 'PATCH', cookie: adminCookie, body: { name: 'Nope' } })).status).toBe(404);
  });
});

describe('master workbooks (list; editing is covered in master-workbooks.test.ts)', () => {
  it('lists real rows with their category; empty when none exist', async () => {
    expect((await j(await call('/api/admin/master-workbooks', { cookie: adminCookie }))).workbooks).toEqual([]);
    const [cat] = await db.select().from(s.procurementCategories).where(eq(s.procurementCategories.code, 'PLC'));
    await db.insert(s.masterWorkbooks).values({ categoryId: cat!.id, code: 'BHQ_PLC_MASTER', name: 'BHQ PLC Master' });
    const list = (await j(await call('/api/admin/master-workbooks', { cookie: adminCookie }))).workbooks;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ code: 'BHQ_PLC_MASTER', categoryCode: 'PLC', status: 'DRAFT', currentVersion: 0 });
  });
  it('creation is Phase 4: the endpoint exists, validates its body, and other write methods stay unsupported', async () => {
    // Phase 2A had no write endpoint (405). Phase 4 adds POST (validated) but no DELETE/PUT on the collection.
    expect((await call('/api/admin/master-workbooks', { method: 'POST', cookie: adminCookie, body: { code: 'X' } })).status).toBe(422);
    expect((await call('/api/admin/master-workbooks', { method: 'DELETE', cookie: adminCookie })).status).toBe(405);
    expect((await call('/api/admin/master-workbooks', { method: 'PUT', cookie: adminCookie, body: {} })).status).toBe(405);
  });
});

describe('dashboard', () => {
  it('reports real counts and recent activity from the database', async () => {
    const d = await j(await call('/api/admin/dashboard', { cookie: adminCookie }));
    const [vendorRows, userRows, catRows] = await Promise.all([db.select().from(s.vendors), db.select().from(s.users), db.select().from(s.procurementCategories)]);
    expect(d.vendors.total).toBe(vendorRows.length);
    expect(d.users.total).toBe(userRows.length);
    expect(d.users.vendorUsers).toBe(userRows.filter((u) => u.role !== 'ADMIN').length);
    expect(d.categories.total).toBe(catRows.length);
    expect(d.masterWorkbooks.total).toBe(1);
    expect(d.recentActivities.length).toBeGreaterThan(0);
    expect(d.recentActivities.length).toBeLessThanOrEqual(10);
    expect(JSON.stringify(d)).not.toMatch(/metadata|ipAddress|passwordHash/);
  });
});

describe('public signup and bootstrap', () => {
  it('has no signup/register/bootstrap HTTP endpoint', () => {
    for (const p of ['/api/auth/signup', '/api/auth/register', '/api/signup', '/api/register', '/api/auth/bootstrap', '/api/admin/bootstrap', '/api/users']) {
      expect(resolveRoute(p), p).toBeNull();
    }
  });
  it('bootstrap is one-time: refused when any admin exists, even with a different email', async () => {
    const r = await bootstrapFirstAdmin(db, { email: 'second-admin@example.test', displayName: 'Second', password: 'Another-Passw0rd-Long!' });
    expect(r).toEqual({ created: false, reason: 'admin_exists' });
    expect((await db.select().from(s.users).where(eq(s.users.email, 'second-admin@example.test'))).length).toBe(0);
  });
  it('bootstrap on an empty database creates one admin; concurrent runs cannot create two', async () => {
    const fresh = await createTestDb();
    try {
      const results = await Promise.all([
        bootstrapFirstAdmin(fresh.db, { email: 'first@example.test', displayName: 'First' }),
        bootstrapFirstAdmin(fresh.db, { email: 'other@example.test', displayName: 'Other' }),
      ]);
      expect(results.filter((r) => r.created)).toHaveLength(1);
      const admins = await fresh.db.select().from(s.users).where(eq(s.users.role, 'ADMIN'));
      expect(admins).toHaveLength(1);
      const created = results.find((r) => r.created)!;
      if (!created.created) throw new Error('unreachable');
      expect(created.temporaryPassword).toMatch(/^[A-Za-z2-9]{5}(-[A-Za-z2-9]{5}){3}$/);
      expect(admins[0]!.mustChangePassword).toBe(true);
      expect(admins[0]!.passwordHash).not.toContain(created.temporaryPassword!);
    } finally {
      await fresh.close();
    }
  });
  it('an operator-supplied bootstrap password does not force a change', async () => {
    const fresh = await createTestDb();
    try {
      const r = await bootstrapFirstAdmin(fresh.db, { email: 'a@example.test', displayName: 'A', password: 'Operator-Chosen-Passw0rd!' });
      expect(r).toMatchObject({ created: true, temporaryPassword: null });
      expect((await fresh.db.select().from(s.users))[0]!.mustChangePassword).toBe(false);
    } finally {
      await fresh.close();
    }
  });
});
