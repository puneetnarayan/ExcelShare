import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildConnectionViews } from '../shared/connections.js';
import { parseEmailList } from '../shared/emails.js';
import { formatDateTime } from '../shared/format-datetime.js';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { setEmailTransportForTests, type EmailTransport, type OutgoingEmail } from '../server/services/notifications.js';
import { neonCapacity, resetNeonCapacityCache, storageReport } from '../server/services/reports.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let basics: Awaited<ReturnType<typeof seedBasics>>;
let graph: Awaited<ReturnType<typeof seedWorkbookGraph>>;
let adminCookie: string;
let abbCookie: string;
let sieCookie: string;
const sent: OutgoingEmail[] = [];
const fake: EmailTransport = {
  async send(m) {
    sent.push(m);
    return { id: `m${sent.length}` };
  },
};

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  const method = init.method ?? 'GET';
  const headers = new Headers({ host: 'bhq.example.test', 'x-forwarded-proto': 'https' });
  if (init.cookie) headers.set('cookie', init.cookie);
  if (method !== 'GET') headers.set('origin', ORIGIN);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  const hit = resolveRoute(new URL(ORIGIN + path).pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  const res = await hit.route.handle(new Request(ORIGIN + path, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }), openDb, hit.params);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
async function login(email: string, password: string) {
  const h = resolveRoute('/api/auth/login')!;
  const res = await h.route.handle(new Request(`${ORIGIN}/api/auth/login`, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }), openDb, h.params);
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

beforeAll(async () => {
  process.env.VENDOR_MAIL = 'on'; // mail to vendors is off by default (tests/password-reset.test.ts); here it is tested
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  basics = await seedBasics(db);
  graph = await seedWorkbookGraph(db, [basics.abb.id, basics.siemens.id]);
  for (const wb of graph.workbooks) await db.insert(s.vendorSheets).values({ vendorWorkbookId: wb.id, masterWorkbookId: graph.master.id, masterSheetId: graph.sheet.id });
  adminCookie = await login('admin@example.test', ADMIN_PASSWORD);
  abbCookie = await login('user@abb.example.test', VENDOR_PASSWORD);
  sieCookie = await login('user@siemens.example.test', VENDOR_PASSWORD);
});
afterAll(async () => {
  delete process.env.VENDOR_MAIL;
  setEmailTransportForTests(undefined);
  await t.close();
});
beforeEach(() => {
  sent.length = 0;
  setEmailTransportForTests(fake);
  resetNeonCapacityCache();
});

describe('date-time format dd-mmm-yyyy hh:mm:ss', () => {
  it('formats in a named time zone, pads, and tolerates empty or invalid input', () => {
    expect(formatDateTime('2026-12-06T09:05:03Z', 'UTC')).toBe('06-Dec-2026 09:05:03');
    expect(formatDateTime('2026-12-06T18:30:00Z', 'Asia/Kolkata')).toBe('07-Dec-2026 00:00:00');
    expect(formatDateTime('2026-01-02T00:00:00Z', 'UTC')).toBe('02-Jan-2026 00:00:00');
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('nonsense')).toBe('—');
  });
});

describe('Cc list parsing', () => {
  it('splits on commas/semicolons/spaces, lower-cases, de-duplicates and reports invalid entries', () => {
    expect(parseEmailList('A@x.com, b@y.org;a@x.com  c@z.in')).toEqual({ emails: ['a@x.com', 'b@y.org', 'c@z.in'], invalid: [] });
    expect(parseEmailList('ok@x.com, nope, @bad')).toEqual({ emails: ['ok@x.com'], invalid: ['nope', '@bad'] });
    expect(parseEmailList('')).toEqual({ emails: [], invalid: [] });
  });
});

describe('connections views', () => {
  const a = (over: Partial<Parameters<typeof buildConnectionViews>[0][number]>) => ({
    assignmentId: 'a', status: 'ACTIVE', vendorId: 'v1', vendorCode: 'ABB', vendorName: 'ABB', toEmail: 'To@abb.com', ccEmails: ['cc1@x.com', 'cc2@x.com'], packageId: 'p1', packageCode: 'PLC', packageName: 'PLC pkg', vendorWorkbookCode: 'PLC_ABB', ...over,
  });
  it('builds vendor-wise, e-mail-wise and package-wise views and ignores revoked assignments', () => {
    const users = [{ email: 'u@abb.com', name: 'U', vendorId: 'v1', vendorName: 'ABB', active: true }];
    const v = buildConnectionViews(
      [a({}), a({ assignmentId: 'b', packageId: 'p2', packageCode: 'DCS', packageName: 'DCS pkg', ccEmails: ['cc1@x.com'] }), a({ assignmentId: 'c', status: 'REVOKED', vendorId: 'v2', vendorName: 'Old', vendorCode: 'OLD', packageId: 'p3', packageCode: 'GONE' })],
      users,
    );
    expect(v.byVendor).toHaveLength(1);
    expect(v.byVendor[0]!.packages.map((p) => p.code)).toEqual(['DCS', 'PLC']);
    const cc1 = v.byEmail.find((e) => e.email === 'cc1@x.com')!;
    expect(cc1.roles).toEqual(['Cc']);
    expect(cc1.packages.map((p) => p.code)).toEqual(['DCS', 'PLC']);
    expect(v.byEmail.find((e) => e.email === 'cc2@x.com')!.packages.map((p) => p.code)).toEqual(['PLC']);
    expect(v.byEmail.find((e) => e.email === 'to@abb.com')!.roles).toEqual(['To']);
    expect(v.byEmail.find((e) => e.email === 'u@abb.com')!.roles).toEqual(['Portal user']);
    expect(v.byPackage.map((p) => p.packageCode)).toEqual(['DCS', 'PLC']);
    expect(v.byPackage.find((p) => p.packageCode === 'PLC')).toMatchObject({ toEmails: ['to@abb.com'], ccEmails: ['cc1@x.com', 'cc2@x.com'], userEmails: ['u@abb.com'] });
    expect(JSON.stringify(v)).not.toContain('GONE');
  });
});

describe('Cc list, connections report and storage report (API)', () => {
  it('Admin saves several Cc addresses per vendor/package; vendors cannot', async () => {
    const assignment = (await db.select().from(s.vendorAssignments).where(eq(s.vendorAssignments.vendorId, basics.abb.id)))[0]!;
    const denied = await call(`/api/admin/assignments/${assignment.id}/cc`, { method: 'PUT', cookie: abbCookie, body: { ccEmails: ['x@y.com'] } });
    expect([401, 403]).toContain(denied.status);
    const bad = await call(`/api/admin/assignments/${assignment.id}/cc`, { method: 'PUT', cookie: adminCookie, body: { ccEmails: ['not-an-email'] } });
    expect(bad.status).toBe(422);
    const ok = await call(`/api/admin/assignments/${assignment.id}/cc`, { method: 'PUT', cookie: adminCookie, body: { ccEmails: ['Boss@abb-corp.org', 'qa@abb-corp.org', 'boss@abb-corp.org'] } });
    expect(ok.status).toBe(200);
    expect(ok.body.ccEmails).toEqual(['boss@abb-corp.org', 'qa@abb-corp.org']);
    const list = await call(`/api/admin/master-workbooks/${graph.master.id}/assignments`, { cookie: adminCookie });
    expect(list.body.assignments.find((r: any) => r.vendorCode === 'ABB').ccEmails).toEqual(['boss@abb-corp.org', 'qa@abb-corp.org']);
    const rep = await call('/api/admin/reports/connections', { cookie: adminCookie });
    expect(rep.status).toBe(200);
    expect(rep.body.assignments.some((r: any) => r.ccEmails.includes('qa@abb-corp.org'))).toBe(true);
    expect((await call('/api/admin/reports/connections', { cookie: abbCookie })).status).toBeGreaterThanOrEqual(401);
  });

  it('storage report attributes bytes to vendors and packages and never exceeds what exists', async () => {
    const before = (await storageReport(db, {})).vendors.find((v) => v.code === 'ABB')!.bytes;
    const noise = Array.from({ length: 800 }, (_, i) => (i * 2654435761 % 4294967296).toString(36)).join('');
    await db.insert(s.vendorResponses).values({ vendorSheetId: (await db.select().from(s.vendorSheets).where(eq(s.vendorSheets.vendorWorkbookId, graph.workbooks[0]!.id)))[0]!.id, masterSheetId: graph.sheet.id, masterRowId: graph.row.id, masterColumnId: graph.col.id, value: noise });
    const r = await storageReport(db, {});
    expect(r.neon.configured).toBe(false);
    expect(r.databaseBytes).toBeGreaterThan(0);
    expect(r.vendors.find((v) => v.code === 'ABB')!.bytes - before).toBeGreaterThan(2000); // stored size (after PostgreSQL compression)
    const pkg = r.packages.find((p) => p.id === graph.master.id)!;
    expect(pkg.masterBytes).toBeGreaterThan(0);
    expect(pkg.vendorBytes).toBeGreaterThan(2000);
    expect(pkg.bytes).toBe(pkg.masterBytes + pkg.vendorBytes);
    expect(pkg.vendors).toBe(2);
    const light = await call('/api/admin/reports/neon-allowance', { cookie: adminCookie }); // the side panel's figures, without the table sizes
    expect(light.status).toBe(200);
    expect(Object.keys(light.body)).toEqual(['neon']);
    const api = await call('/api/admin/reports/storage', { cookie: adminCookie });
    expect(api.status).toBe(200);
    expect(api.body.neon.configured).toBe(false);
  });
});

describe('Network transfer per workbook', () => {
  it('logs each opened worksheet and adds the MB up per workbook (master, vendor and Admin views)', async () => {
    const wb = graph.workbooks[0]!;
    const sheetUrl = `/api/vendor/workbooks/${wb.id}/sheets/${graph.sheet.id}/document`;
    expect((await call(sheetUrl, { cookie: abbCookie })).status).toBe(200);
    expect((await call(sheetUrl, { cookie: abbCookie })).status).toBe(200);
    expect((await call(`/api/admin/sheets/${graph.sheet.id}/document`, { cookie: adminCookie })).status).toBe(200);
    const masterRow = (await call('/api/admin/reports/transfer', { cookie: adminCookie })).body.rows.find((r: any) => r.id === graph.master.id);
    expect(masterRow).toMatchObject({ kind: 'master', opens: 1 });
    const rep = await call('/api/admin/reports/transfer', { cookie: adminCookie });
    expect(rep.status).toBe(200);
    expect(rep.body.measuring).toBe(true);
    const v = rep.body.rows.find((r: any) => r.id === wb.id);
    expect(v).toMatchObject({ kind: 'vendor', opens: 2 });
    expect(v.vendorName).toBeTruthy();
    expect(v.department).toBeTruthy();
    expect(v.packageName).toBeTruthy();
    expect(v.perOpenBytes).toBeGreaterThan(100);
    expect(v.monthBytes).toBe(v.totalBytes);
    expect(v.totalBytes).toBeGreaterThanOrEqual(v.perOpenBytes * 2 - 2);
    const untouched = rep.body.rows.find((r: any) => r.id === graph.workbooks[1]!.id);
    expect(untouched).toMatchObject({ perOpenEstimated: true, opens: 0, totalBytes: 0 });
    expect(untouched.perOpenBytes).toBeGreaterThan(0);
    expect(v.perOpenEstimated).toBe(false);
    expect(rep.body.monthBytes).toBeGreaterThan(0);
    expect((await call('/api/admin/reports/transfer', { cookie: abbCookie })).status).toBeGreaterThanOrEqual(401);
  });
});

describe('Neon capacity (all projects in the account)', () => {
  const fakeFetch = (calls: string[]): typeof fetch =>
    (async (url: string, init: any) => {
      calls.push(`${url}|${init?.headers?.Authorization ?? ''}`);
      if (String(url).endsWith('/projects/p1')) return Response.json({ project: { data_transfer_bytes: 2 * 1024 ** 3, compute_time_seconds: 7200, consumption_period_end: '2027-01-01T00:00:00Z' } });
      if (String(url).endsWith('/projects/p1/endpoints')) return Response.json({ endpoints: [{ id: 'ep-mine-123' }] });
      if (String(url).includes('/endpoints')) return Response.json({ endpoints: [{ id: 'ep-other' }] });
      if (String(url).includes('/branches')) return Response.json({ branches: [{ logical_size: 100 * 1024 * 1024 }, { logical_size: 50 * 1024 * 1024 }] });
      return Response.json({ projects: [{ id: 'p1', name: 'App one' }, { id: 'p2', name: 'App two' }] });
    }) as unknown as typeof fetch;

  it('says it is not configured without NEON_API_KEY (and does not call out)', async () => {
    const calls: string[] = [];
    const r = await neonCapacity({}, fakeFetch(calls));
    expect(r).toMatchObject({ configured: false, projects: [], totalLimitBytes: 20 * 1024 ** 3, perProjectLimitBytes: 1024 ** 3 });
    expect(calls).toHaveLength(0);
  });
  it('sums branch sizes per project and reports used and free capacity; limits can be overridden', async () => {
    const calls: string[] = [];
    const r = await neonCapacity({ NEON_API_KEY: 'k-secret', NEON_TOTAL_LIMIT_GB: '10' }, fakeFetch(calls));
    expect(r.configured).toBe(true);
    expect(r.projects).toHaveLength(2);
    expect(r.projects[0]).toMatchObject({ usedBytes: 150 * 1024 * 1024, branches: 2 });
    expect(r.usedBytes).toBe(300 * 1024 * 1024);
    expect(r.totalLimitBytes).toBe(10 * 1024 ** 3);
    expect(calls.every((c) => c.endsWith('|Bearer k-secret'))).toBe(true);
    expect(JSON.stringify(r)).not.toContain('k-secret');
  });
  it('reports this month\'s transfer and compute and finds this app\'s own project by its endpoint', async () => {
    const r = await neonCapacity({ NEON_API_KEY: 'k', DATABASE_URL: 'postgres://u:p@ep-mine-123-pooler.c-5.ap-southeast-1.aws.neon.tech/db' }, fakeFetch([]));
    const p1 = r.projects.find((p) => p.id === 'p1')!;
    const p2 = r.projects.find((p) => p.id === 'p2')!;
    expect(p1).toMatchObject({ current: true, transferBytes: 2 * 1024 ** 3, computeSeconds: 7200, resetsAt: '2027-01-01T00:00:00Z' });
    expect(p2).toMatchObject({ current: false, transferBytes: null, computeSeconds: null });
    expect(r).toMatchObject({ transferLimitBytes: 5 * 1024 ** 3, computeLimitSeconds: 100 * 3600, projectsLimit: 100 });
  });
  it('asks for everything about the projects at once, and callers at the same moment share one reading', async () => {
    resetNeonCapacityCache();
    const calls: string[] = [];
    let open = 0;
    let most = 0;
    const slow = (async (url: string, init: any) => {
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 20));
      open--;
      return fakeFetch(calls)(url, init);
    }) as unknown as typeof fetch;
    const env = { NEON_API_KEY: 'k-shared', DATABASE_URL: 'postgres://u:p@ep-mine-123-pooler.c-5.ap-southeast-1.aws.neon.tech/db' };
    const [a, b] = await Promise.all([neonCapacity(env, slow), neonCapacity(env, slow)]);
    expect(a).toEqual(b);
    expect(calls).toHaveLength(7); // the list, then three calls for each of the two projects
    expect(most).toBe(6);
  });
  it('a key with line breaks is rejected without being sent or shown', async () => {
    const calls: string[] = [];
    const r = await neonCapacity({ NEON_API_KEY: 'nak_secret\nAWS_SECRET=zzz' }, fakeFetch(calls));
    expect(r.error).toContain('not a single key');
    expect(calls).toHaveLength(0);
    expect(JSON.stringify(r)).not.toContain('nak_secret');
  });
  it('a library error that quotes the header is replaced by a generic message', async () => {
    const boom = (async () => { throw new TypeError('Headers.append: "Bearer k-secret" is an invalid header value'); }) as unknown as typeof fetch;
    const r = await neonCapacity({ NEON_API_KEY: 'k-secret' }, boom);
    expect(r.error).toBe('Neon API request failed');
  });
  it('an API failure is reported without leaking the key', async () => {
    const bad = (async () => new Response('no', { status: 401 })) as unknown as typeof fetch;
    const r = await neonCapacity({ NEON_API_KEY: 'k-secret' }, bad);
    expect(r.configured).toBe(true);
    expect(r.error).toContain('401');
    expect(JSON.stringify(r)).not.toContain('k-secret');
  });
});

describe('E-mail the submitted Excel file to the vendor (To) with the Cc list', () => {
  async function submitAbb() {
    const wb = graph.workbooks[0]!;
    await db.insert(s.submissions).values({ vendorWorkbookId: wb.id, roundNumber: 1, status: 'SUBMITTED', syncedVersion: 1, submittedBy: basics.abbUser.id });
    await db.update(s.vendorWorkbooks).set({ status: 'SUBMITTED' }).where(eq(s.vendorWorkbooks.id, wb.id));
    return wb;
  }

  it('is refused until the workbook is submitted; goes to the allotted person (test addresses are skipped)', async () => {
    const wb = graph.workbooks[0]!;
    const early = await call(`/api/vendor/workbooks/${wb.id}/email-copy`, { method: 'POST', cookie: abbCookie });
    expect(early.status).toBe(409);
    await submitAbb();
    const none = await call(`/api/vendor/workbooks/${wb.id}/email-copy`, { method: 'POST', cookie: abbCookie });
    expect(none.status).toBe(200);
    expect(none.body.result).toBe('skipped'); // the allotted user's address is a reserved test address
  });

  it('sends one real .xlsx attachment: To = vendor e-mail, Cc = the Cc list; a double click does not send twice', async () => {
    const wb = graph.workbooks[0]!;
    // To = the person the workbook was allotted to.
    await db.update(s.users).set({ email: 'Purchasing@abb-corp.org' }).where(eq(s.users.id, basics.abbUser.id));
    await db.delete(s.notificationLog); // the previous test's (skipped) attempt is in the same minute
    const first = await call(`/api/vendor/workbooks/${wb.id}/email-copy`, { method: 'POST', cookie: abbCookie });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ result: 'sent', to: ['purchasing@abb-corp.org'], cc: ['boss@abb-corp.org', 'qa@abb-corp.org'] });
    expect(sent).toHaveLength(1);
    const m = sent[0]!;
    expect(m.to).toEqual(['purchasing@abb-corp.org']);
    expect(m.cc).toEqual(['boss@abb-corp.org', 'qa@abb-corp.org']);
    const att = m.attachments![0]!;
    expect(att.filename).toMatch(/^BHQ_PLC_V0_\d\d-[A-Z][a-z]{2}-\d{4}\.xlsx$/);
    expect(att.content.subarray(0, 2).toString()).toBe('PK'); // a real xlsx (zip) file
    const JSZip = (await import('jszip')).default;
    expect(Object.keys((await JSZip.loadAsync(att.content)).files)).toContain('xl/workbook.xml');
    expect(m.subject).toContain('BHQ_PLC_V0');
    const again = await call(`/api/vendor/workbooks/${wb.id}/email-copy`, { method: 'POST', cookie: abbCookie });
    expect(again.body.result).toBe('duplicate');
    expect(sent).toHaveLength(1);
  });

  it("another vendor cannot e-mail someone else's workbook; test/reserved addresses are never mailed", async () => {
    const wb = graph.workbooks[0]!;
    const other = await call(`/api/vendor/workbooks/${wb.id}/email-copy`, { method: 'POST', cookie: sieCookie });
    expect([403, 404]).toContain(other.status);
    expect(sent).toHaveLength(0);
    await db.update(s.users).set({ email: 'someone@abb.example.test' }).where(eq(s.users.id, basics.abbUser.id));
    await db.delete(s.notificationLog);
    const r = await call(`/api/vendor/workbooks/${wb.id}/email-copy`, { method: 'POST', cookie: abbCookie });
    expect(r.body.result).toBe('skipped');
    expect(sent).toHaveLength(0);
  });
});
