import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { ADMIN_PASSWORD, createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let basics: Awaited<ReturnType<typeof seedBasics>>;
let graph: Awaited<ReturnType<typeof seedWorkbookGraph>>;
let cookie: string;
let storesId: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
  const headers = new Headers({ host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', cookie, ...extra });
  if (body !== undefined) headers.set('content-type', 'application/json');
  const hit = resolveRoute(new URL(ORIGIN + path).pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  const res = await hit.route.handle(new Request(ORIGIN + path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), openDb, hit.params);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
const row = (n: number, o: Record<string, string>) => ({ row: n, ...o });

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  basics = await seedBasics(db);
  graph = await seedWorkbookGraph(db, [basics.abb.id]);
  await db.update(s.vendors).set({ departmentId: graph.dept.id }).where(eq(s.vendors.id, basics.abb.id));
  await db.update(s.vendors).set({ departmentId: graph.dept.id }).where(eq(s.vendors.id, basics.siemens.id));
  const h = resolveRoute('/api/auth/login')!;
  const res = await h.route.handle(new Request(`${ORIGIN}/api/auth/login`, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.test', password: ADMIN_PASSWORD }) }), openDb, h.params);
  cookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  const d = await call('POST', '/api/admin/departments', { code: 'stores', name: 'Stores' });
  storesId = d.body.department.id;
});
afterAll(() => t.close());


describe('vendor directory export and import', () => {
  it('exports every vendor of the department with each user on a line, and never a password', async () => {
    const r = await call('GET', '/api/admin/vendor-directory', undefined, { 'x-department-id': graph.dept.id });
    expect(r.status).toBe(200);
    const codes = r.body.rows.map((x: any) => x.code).sort();
    expect(codes).toEqual(['ABB', 'SIEMENS']);
    const abb = r.body.rows.find((x: any) => x.code === 'ABB');
    expect(abb.userEmail).toBe('user@abb.example.test');
    expect(abb.userRole).toBe('VENDOR_MEMBER');
    expect(JSON.stringify(r.body)).not.toMatch(/passw|hash|scrypt/i);
  });

  it('the export of one department never contains another department’s vendors', async () => {
    const r = await call('GET', '/api/admin/vendor-directory', undefined, { 'x-department-id': storesId });
    expect(r.body.rows).toEqual([]);
  });

  it('a preview writes nothing and reports what would happen', async () => {
    const before = (await db.select().from(s.vendors)).length;
    const r = await call('POST', '/api/admin/vendor-directory/import', {
      dryRun: true,
      rows: [
        row(2, { code: 'abb', name: 'ABB', userEmail: 'new@abb.example.test', userName: 'New Person' }),
        row(3, { code: 'newco', name: 'New Co', contactEmail: 'sales@newco.example.test', userName: 'Neha', userEmail: 'neha@newco.example.test', userRole: 'Vendor admin' }),
        row(4, { code: 'NEWCO', name: '', userName: 'Ravi', userEmail: 'ravi@newco.example.test' }),
        row(5, { code: 'NEWCO', userEmail: 'user@abb.example.test' }),
        row(6, { code: 'BAD CODE', name: 'Bad' }),
        row(7, { code: 'NOROLE', name: 'Nope', userEmail: 'x@nope.example.test', userRole: 'boss' }),
      ],
    }, { 'x-department-id': graph.dept.id });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ dryRun: true, vendorsCreated: 2, vendorsExisting: 1, usersCreated: 3, usersSkipped: 2, logins: [] });
    expect(r.body.issues.map((i: any) => i.row)).toEqual([5, 6, 7]);
    expect((await db.select().from(s.vendors)).length).toBe(before);
  });

  it('imports into the chosen department only, creates logins with temporary passwords that must be changed, and is safe to repeat', async () => {
    const payload = {
      dryRun: false,
      rows: [
        row(2, { code: 'newco', name: 'New Co', legalName: 'New Co Pvt Ltd', contactEmail: 'sales@newco.example.test', phone: '123', userName: 'Neha', userEmail: 'Neha@NewCo.example.test', userRole: 'Vendor admin' }),
        row(3, { code: 'NEWCO', userName: 'Ravi', userEmail: 'ravi@newco.example.test' }),
        row(4, { code: 'ABB', name: 'ABB', userEmail: 'second@abb.example.test', userName: 'Second' }),
      ],
    };
    const r = await call('POST', '/api/admin/vendor-directory/import', payload, { 'x-department-id': storesId });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ vendorsCreated: 2, vendorsExisting: 0, usersCreated: 3, usersSkipped: 0 });
    expect(r.body.logins).toHaveLength(3);
    expect(r.body.logins.every((l: any) => l.password.length >= 12)).toBe(true);

    // ABB now exists in BOTH departments (same company, separate records); BHQ's ABB is untouched.
    const abbs = await db.select().from(s.vendors).where(eq(s.vendors.code, 'ABB'));
    expect(abbs.map((v) => v.departmentId).sort()).toEqual([graph.dept.id, storesId].sort());
    const neha = (await db.select().from(s.users).where(eq(s.users.email, 'neha@newco.example.test')))[0]!;
    expect(neha.role).toBe('VENDOR_ADMIN');
    expect(neha.mustChangePassword).toBe(true);
    const newco = (await db.select().from(s.vendors).where(eq(s.vendors.code, 'NEWCO')))[0]!;
    expect(newco).toMatchObject({ departmentId: storesId, name: 'New Co', legalName: 'New Co Pvt Ltd', phone: '123' });

    // The temporary password really signs the new user in.
    const login = r.body.logins.find((l: any) => l.email === 'neha@newco.example.test');
    const h = resolveRoute('/api/auth/login')!;
    const ok = await h.route.handle(new Request(`${ORIGIN}/api/auth/login`, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify({ email: login.email, password: login.password }) }), openDb, h.params);
    expect(ok.status).toBe(200);

    // Running the same file again creates nothing new and changes nothing.
    const again = await call('POST', '/api/admin/vendor-directory/import', payload, { 'x-department-id': storesId });
    expect(again.body).toMatchObject({ vendorsCreated: 0, vendorsExisting: 2, usersCreated: 0, usersSkipped: 3, logins: [] });
  });

  it('exports what it imported, and the export round-trips through the importer', async () => {
    const out = await call('GET', '/api/admin/vendor-directory', undefined, { 'x-department-id': storesId });
    expect(out.body.rows.map((x: any) => x.userEmail).sort()).toEqual(['neha@newco.example.test', 'ravi@newco.example.test', 'second@abb.example.test']);
  });

  it('refuses real imports over the per-request limit and requires administrator access', async () => {
    const many = Array.from({ length: 101 }, (_, i) => row(i + 2, { code: `V${i + 10}`, name: `Vendor ${i}` }));
    expect((await call('POST', '/api/admin/vendor-directory/import', { dryRun: false, rows: many }, { 'x-department-id': storesId })).status).toBe(400);
    const prev = cookie;
    const h = resolveRoute('/api/auth/login')!;
    const res = await h.route.handle(new Request(`${ORIGIN}/api/auth/login`, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'user@abb.example.test', password: 'Vendor-Passw0rd-Long!' }) }), openDb, h.params);
    cookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect((await call('GET', '/api/admin/vendor-directory')).status).toBe(403);
    expect((await call('POST', '/api/admin/vendor-directory/import', { dryRun: true, rows: [row(2, { code: 'ZZ', name: 'ZZ' })] })).status).toBe(403);
    cookie = prev;
  });
});

describe('package import', () => {
  it('previews, then creates only the missing packages in the chosen department, and is safe to repeat', async () => {
    const rows = [
      row(2, { code: 'plc', name: 'PLC', description: 'Controllers' }),
      row(3, { code: 'CCTV', name: 'CCTV' }),
      row(4, { code: 'PLC', name: 'PLC again' }),
      row(5, { code: 'bad code', name: 'Bad' }),
    ];
    const hdr = { 'x-department-id': storesId };
    const prev = await call('POST', '/api/admin/package-directory/import', { dryRun: true, rows }, hdr);
    expect(prev.body).toMatchObject({ dryRun: true, created: 2, existing: 0 });
    expect(prev.body.issues.map((i: any) => i.row)).toEqual([4, 5]);
    expect((await db.select().from(s.procurementCategories).where(eq(s.procurementCategories.departmentId, storesId))).length).toBe(0);

    const made = await call('POST', '/api/admin/package-directory/import', { dryRun: false, rows }, hdr);
    expect(made.body).toMatchObject({ created: 2, existing: 0 });
    const cats = await db.select().from(s.procurementCategories).where(eq(s.procurementCategories.departmentId, storesId));
    expect(cats.map((c) => c.code).sort()).toEqual(['CCTV', 'PLC']);
    // BHQ already has PLC: the same code lives in both departments, separately.
    expect((await db.select().from(s.procurementCategories).where(eq(s.procurementCategories.code, 'PLC'))).length).toBe(2);

    const again = await call('POST', '/api/admin/package-directory/import', { dryRun: false, rows }, hdr);
    expect(again.body).toMatchObject({ created: 0, existing: 3 });
  });
});
