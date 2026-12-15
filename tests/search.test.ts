import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEARCH_COLUMNS, highlightParts, matchesSearch, parseSearch } from '../shared/search-query.js';
import { faviconHref, identityFor } from '../src/lib/tab-meta.js';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let adminCookie: string;
let abbCookie: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(path: string, cookie?: string) {
  const headers = new Headers({ host: 'bhq.example.test', 'x-forwarded-proto': 'https' });
  if (cookie) headers.set('cookie', cookie);
  const hit = resolveRoute(new URL(ORIGIN + path).pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  const res = await hit.route.handle(new Request(ORIGIN + path, { headers }), openDb, hit.params);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
async function login(email: string, password: string) {
  const h = resolveRoute('/api/auth/login')!;
  const res = await h.route.handle(new Request(`${ORIGIN}/api/auth/login`, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }), openDb, h.params);
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}
const search = (q: string, cookie = adminCookie) => call(`/api/admin/search?q=${encodeURIComponent(q)}`, cookie);
const titles = (r: { body: any }) => (r.body.hits as { kind: string; title: string }[]).map((h) => `${h.kind}:${h.title}`);

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  const basics = await seedBasics(db);
  const graph = await seedWorkbookGraph(db, [basics.abb.id, basics.siemens.id]);
  await db.update(s.vendors).set({ contactEmail: 'sales@abb.example.test' }).where(eq(s.vendors.id, basics.abb.id));
  void graph;
  adminCookie = await login('admin@example.test', ADMIN_PASSWORD);
  abbCookie = await login('user@abb.example.test', VENDOR_PASSWORD);
});
afterAll(() => t.close());


describe('search query language', () => {
  it('ANDs words and ORs across the word OR', () => {
    const p = parseSearch('abb plc OR siemens');
    expect(p.groups).toEqual([['abb', 'plc'], ['siemens']]);
    expect(matchesSearch(p, 'ABB PLC Master')).toBe(true);
    expect(matchesSearch(p, 'Siemens drives')).toBe(true);
    expect(matchesSearch(p, 'ABB drives')).toBe(false);
  });
  it('ignores stray ORs and matches nothing when empty', () => {
    expect(parseSearch('OR abb OR').groups).toEqual([['abb']]);
    expect(matchesSearch(parseSearch('   '), 'anything')).toBe(false);
  });
  it('"or" in any case is OR', () => {
    expect(parseSearch('abb or siemens').groups).toEqual([['abb'], ['siemens']]);
    expect(parseSearch('abb Or siemens').groups).toEqual([['abb'], ['siemens']]);
  });
  it('marks each typed word with its position', () => {
    const parts = highlightParts(parseSearch('abb plc'), 'ABB PLC Master');
    expect(parts.filter((p) => p.term !== null).map((p) => [p.text, p.term])).toEqual([['ABB', 0], ['PLC', 1]]);
  });
});

describe('admin search endpoint', () => {
  it('finds vendors, workbooks and e-mails as you type', async () => {
    const r = await search('abb');
    expect(r.status).toBe(200);
    const list = titles(r);
    expect(list).toContain('vendor:ABB');
    expect(list).toContain('vendor-workbook:BHQ PLC V0');
    expect(list).toContain('email:sales@abb.example.test');
    expect(list).toContain('email:user@abb.example.test');
    expect(list).not.toContain('vendor:Siemens');
  });
  it('searches packages and master workbooks', async () => {
    const list = titles(await search('plc'));
    expect(list).toContain('package:PLC');
    expect(list).toContain('workbook:BHQ PLC Master');
  });
  it('ANDs words and ORs with OR', async () => {
    expect(titles(await search('abb siemens'))).toEqual([]);
    const either = titles(await search('abb OR siemens'));
    expect(either).toContain('vendor:ABB');
    expect(either).toContain('vendor:Siemens');
    expect(titles(await search('plc v1'))).toEqual(['vendor-workbook:BHQ PLC V1']);
  });
  it('returns table fields for the Search page, with long lists on request', async () => {
    const r = await call(`/api/admin/search?q=${encodeURIComponent('abb')}&full=1`, adminCookie);
    const hits = r.body.hits as { kind: string; fields: string[] }[];
    expect(hits.find((h) => h.kind === 'vendor')!.fields).toHaveLength(SEARCH_COLUMNS.vendor.length);
    expect(hits.find((h) => h.kind === 'vendor-workbook')!.fields).toHaveLength(SEARCH_COLUMNS['vendor-workbook'].length);
    expect(hits.find((h) => h.kind === 'email')!.fields).toHaveLength(SEARCH_COLUMNS.email.length);
    const pkg = (await search('plc')).body.hits.find((h: any) => h.kind === 'package');
    expect(pkg.fields).toHaveLength(SEARCH_COLUMNS.package.length);
    const wb = (await search('plc')).body.hits.find((h: any) => h.kind === 'workbook');
    expect(wb.fields).toHaveLength(SEARCH_COLUMNS.workbook.length);
  });
  it('returns nothing for an empty query and refuses vendors', async () => {
    expect((await search('')).body.hits).toEqual([]);
    expect((await search('abb', abbCookie)).status).toBe(403);
    expect((await search('abb', '')).status).toBe(401);
  });
});

describe('workbook load time in the activity log', () => {
  async function post(body: unknown, cookie: string) {
    const h = resolveRoute('/api/admin/workbook-loads')!;
    const res = await h.route.handle(new Request(`${ORIGIN}/api/admin/workbook-loads`, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json', cookie }, body: JSON.stringify(body) }), openDb, h.params);
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  }
  it('stores the file name and seconds, and shows them in the log', async () => {
    const [wb] = await db.select({ id: s.masterWorkbooks.id, code: s.masterWorkbooks.code, name: s.masterWorkbooks.name }).from(s.masterWorkbooks).limit(1);
    const res = await post({ kind: 'master', id: wb!.id, seconds: 2.34 }, adminCookie);
    expect(res.status).toBe(200);
    expect(res.body.recorded).toBe(true);
    const log = await call('/api/admin/logs?scope=all', adminCookie);
    const entry = (log.body.entries as any[]).find((e) => e.action === 'workbook.loaded');
    expect(entry.fileName).toBe(`${wb!.code} ${wb!.name}`);
    expect(entry.loadSeconds).toBe(2.3);
  });
  it('logs a vendor user\'s own load with their name', async () => {
    const [vw] = await db.select({ id: s.vendorWorkbooks.id, code: s.vendorWorkbooks.code, name: s.vendorWorkbooks.name }).from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.vendorId, (await db.select({ id: s.vendors.id }).from(s.vendors).where(eq(s.vendors.code, 'ABB')))[0]!.id)).limit(1);
    const h = resolveRoute(`/api/vendor/workbooks/${vw!.id}/load-time`)!;
    const res = await h.route.handle(new Request(`${ORIGIN}/api/vendor/workbooks/${vw!.id}/load-time`, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json', cookie: abbCookie }, body: JSON.stringify({ seconds: 4.26 }) }), openDb, h.params);
    expect(res.status).toBe(200);
    const log = await call('/api/admin/logs?scope=vendor', adminCookie);
    const entry = (log.body.entries as any[]).find((e) => e.action === 'workbook.loaded');
    expect(entry).toMatchObject({ fileName: `${vw!.code} ${vw!.name}`, loadSeconds: 4.3, actorRole: 'VENDOR_MEMBER' });
    expect(entry.actor).toBeTruthy();
    expect(entry.loginId).toContain('@');
  });
  it('can list only the rows that carry load times', async () => {
    const all = await call('/api/admin/logs?scope=all', adminCookie);
    const only = await call('/api/admin/logs?scope=all&loads=1', adminCookie);
    expect((all.body.entries as any[]).some((e) => e.action !== 'workbook.loaded')).toBe(true);
    expect(only.body.entries.length).toBeGreaterThan(0);
    expect((only.body.entries as any[]).every((e) => e.action === 'workbook.loaded' && e.loadSeconds !== null)).toBe(true);
  });
  it('refuses vendors and bad input', async () => {
    expect([401, 403]).toContain((await post({ kind: 'master', id: '00000000-0000-4000-8000-000000000000', seconds: 1 }, abbCookie)).status);
    expect((await post({ kind: 'master', id: 'nope', seconds: 1 }, adminCookie)).status).toBe(422);
  });
});

describe('tab identity', () => {
  it('gives each screen its own icon and name', () => {
    expect(identityFor('/admin/vendors')).toEqual({ title: 'Vendor/User', icon: '🏢' });
    expect(identityFor('/admin/vendors/abc').icon).not.toBe(identityFor('/admin/vendors').icon);
    expect(identityFor('/admin/compare/view').title).toBe('Compare view');
    expect(identityFor('/vendor').title).toBe('My workbooks');
    expect(identityFor('/admin/search').title).toBe('Search');
    expect(identityFor('/vendor/search').title).toBe('Search');
    const icons = new Set(['/admin', '/admin/vendors', '/admin/categories', '/admin/workbooks', '/admin/compare', '/admin/compare/view', '/admin/activity', '/admin/idle', '/admin/connections', '/admin/storage', '/vendor', '/admin/search'].map((p) => identityFor(p).icon));
    expect(icons.size).toBe(12);
  });
  it('builds a data-URI favicon the CSP allows', () => {
    expect(faviconHref('🏢')).toMatch(/^data:image\/svg\+xml,/);
  });
});
