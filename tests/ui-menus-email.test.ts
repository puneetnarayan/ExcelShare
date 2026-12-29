import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contentOf } from '../src/live/sheet/adapter.js';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { LOG_RETAIN, LOG_VIEW_LIMIT, listLogs, pruneActivityLogs } from '../server/services/audit-log.js';
import { emailAdminExcel } from '../server/services/submission-copy.js';
import { appBaseUrl, notifyAdmin, setEmailTransportForTests, type OutgoingEmail } from '../server/services/notifications.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let basics: Awaited<ReturnType<typeof seedBasics>>;
let graph: Awaited<ReturnType<typeof seedWorkbookGraph>>;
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

beforeAll(async () => {
  process.env.VENDOR_MAIL = 'on'; // mail to vendors is off by default (tests/password-reset.test.ts); here it is tested
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  basics = await seedBasics(db);
  graph = await seedWorkbookGraph(db, [basics.abb.id]);
  for (const wb of graph.workbooks) await db.insert(s.vendorSheets).values({ vendorWorkbookId: wb.id, masterWorkbookId: graph.master.id, masterSheetId: graph.sheet.id });
  adminCookie = await login('admin@example.test', ADMIN_PASSWORD);
  abbCookie = await login('user@abb.example.test', VENDOR_PASSWORD);
});
afterAll(async () => {
  delete process.env.VENDOR_MAIL;
  setEmailTransportForTests(undefined);
  await t.close();
});

describe('tint only reacts to content', () => {
  it('ignores style, notices value and formula changes', () => {
    const plain = JSON.stringify(['abc', null]);
    expect(contentOf(plain)).toBe(contentOf(JSON.stringify(['abc', null])));
    expect(contentOf(plain)).not.toBe(contentOf(JSON.stringify(['abd', null])));
    expect(contentOf(plain)).not.toBe(contentOf(JSON.stringify(['abc', '=A1'])));
    expect(contentOf(undefined)).toBe(contentOf(JSON.stringify([null, null])));
  });
});

describe('admin e-mails the vendor Excel file', () => {
  it('attaches the file, sends to the typed address, and refuses a non-Excel payload', async () => {
    const sent: OutgoingEmail[] = [];
    setEmailTransportForTests({ async send(m) { sent.push(m); return { id: 'x' }; } });
    const env = { ...process.env, RESEND_API_KEY: 're_test' } as NodeJS.ProcessEnv;
    const admin = { id: 'a', email: 'admin@example.test', displayName: 'Admin' } as never;
    const id = graph.workbooks[0]!.id;
    const xlsx = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from('rest')]).toString('base64');
    const r = await emailAdminExcel(db, admin, id, { to: ['someone@jsw-mail.org'], fileName: 'Dept_WB_2026-01-01_10-00.xlsx', content: xlsx }, env);
    expect(r.result).toBe('sent');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toEqual(['someone@jsw-mail.org']);
    expect(sent[0]!.attachments?.[0]?.filename).toBe('Dept_WB_2026-01-01_10-00.xlsx');
    await expect(emailAdminExcel(db, admin, id, { to: ['someone@jsw-mail.org'], fileName: 'x.xlsx', content: Buffer.from('not excel').toString('base64') }, env)).rejects.toThrow();
  });
});
describe('admin e-mail button', () => {
  it('links to the vendor file with a pastel orange button and black text', async () => {
    const sent: OutgoingEmail[] = [];
    setEmailTransportForTests({ async send(m) { sent.push(m); return { id: 'x' }; } });
    const env = { ...process.env, APP_BASE_URL: 'https://bhq.example.test/', RESEND_API_KEY: 're_test', NOTIFICATION_ADMIN_EMAIL: 'boss@jsw-mail.org' } as NodeJS.ProcessEnv;
    await notifyAdmin(db, { dedupeKey: 'k1', type: 'WORKBOOK_SUBMITTED', subject: 'Submitted', heading: 'Submitted', facts: [['Vendor', 'ABB']], vendorWorkbookId: graph.workbooks[0]!.id }, env);
    expect(sent).toHaveLength(1);
    const m = sent[0]!;
    expect(m.html).toContain(`href="https://bhq.example.test/admin/vendor-workbooks/${graph.workbooks[0]!.id}"`);
    expect(m.html).toContain('#fed7aa');
    expect(m.html).toContain('color:#000000');
    expect(m.text).toContain(`/admin/vendor-workbooks/${graph.workbooks[0]!.id}`);
  });
  it('resolves the base URL from APP_BASE_URL or Vercel variables', () => {
    expect(appBaseUrl({ APP_BASE_URL: 'https://x.test/' } as NodeJS.ProcessEnv)).toBe('https://x.test');
    expect(appBaseUrl({ APP_BASE_URL: 'x.test' } as NodeJS.ProcessEnv)).toBe('https://x.test');
    expect(appBaseUrl({ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'prod.test', VERCEL_URL: 'pre.test' } as NodeJS.ProcessEnv)).toBe('https://prod.test');
    expect(appBaseUrl({ VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: 'br.test', VERCEL_URL: 'pre.test' } as NodeJS.ProcessEnv)).toBe('https://br.test');
    expect(appBaseUrl({} as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe('audit log view and retention', () => {
  it('keeps the newest entries, still refuses other deletes and updates, and filters by scope', async () => {
    const rows = Array.from({ length: 1130 }, (_, i) => ({
      action: `test.action.${i}`,
      entityType: 'test',
      actorRole: (i % 2 === 0 ? 'VENDOR_MEMBER' : 'ADMIN') as 'VENDOR_MEMBER' | 'ADMIN',
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
    }));
    for (let i = 0; i < rows.length; i += 200) await db.insert(s.activityLogs).values(rows.slice(i, i + 200));

    await expect(db.execute(sql`delete from activity_logs`)).rejects.toThrow();
    await expect(db.execute(sql`update activity_logs set action = 'x'`)).rejects.toThrow();

    const removed = await pruneActivityLogs(db);
    expect(removed).toBeGreaterThanOrEqual(130);
    const count = (await db.execute(sql`select count(*)::int as n from activity_logs`)) as any;
    expect(Number((count.rows ?? count)[0].n)).toBe(LOG_RETAIN);
    const oldest = (await db.execute(sql`select count(*)::int as n from activity_logs where action = 'test.action.0'`)) as any;
    expect(Number((oldest.rows ?? oldest)[0].n)).toBe(0);

    const vendor = await listLogs(db, 'vendor');
    expect(vendor.entries).toHaveLength(LOG_VIEW_LIMIT);
    expect(vendor.entries.every((e) => e.actorRole === 'VENDOR_MEMBER' || e.actorRole === 'VENDOR_ADMIN')).toBe(true);
    const all = await listLogs(db, 'all');
    expect(all.entries).toHaveLength(LOG_VIEW_LIMIT);
    expect(all.entries.some((e) => e.actorRole === 'ADMIN')).toBe(true);
    const times = all.entries.map((e) => e.createdAt);
    expect([...times].sort().reverse()).toEqual(times);
  });

  it('serves /api/admin/logs to the admin only', async () => {
    const ok = await call('/api/admin/logs?scope=all', adminCookie);
    expect(ok.status).toBe(200);
    expect(ok.body.entries.length).toBeLessThanOrEqual(LOG_VIEW_LIMIT);
    expect((await call('/api/admin/logs', abbCookie)).status).toBeGreaterThanOrEqual(401);
    expect((await call('/api/admin/logs')).status).toBe(401);
    expect(basics.abb.id).toBeTruthy();
  });
});

describe('publishing a new master version tells connected vendors what changed', () => {
  it('records versions, e-mails To/Cc with the changed data, hides vendor-hidden columns, and marks cells yellow', async () => {
    const { eq } = await import('drizzle-orm');
    const { updateWorkbook } = await import('../server/services/master-workbooks.js');
    const { setCell } = await import('../server/services/master-workbooks.js');
    const { getVendorSheetDocument } = await import('../server/services/vendor-sheets.js');
    const { getSheetDocument } = await import('../server/services/sheet-document.js');
    const actor = { id: basics.admin.id, email: basics.admin.email, displayName: 'Admin', role: 'ADMIN' } as never;
    const abbUser = { id: basics.abbUser.id, email: basics.abbUser.email, displayName: 'ABB User', role: 'VENDOR_MEMBER', vendor: { id: basics.abb.id } } as never;
    // The mail goes to the person the workbook was allotted to (here: this one user), not to the vendor's general contact.
    await db.update(s.vendors).set({ contactEmail: 'general@abb-corp.org' }).where(eq(s.vendors.id, basics.abb.id));
    await db.update(s.users).set({ email: 'purchasing@abb-corp.org' }).where(eq(s.users.id, basics.abbUser.id));
    await db.update(s.vendorAssignments).set({ ccEmails: ['boss@abb-corp.org'] }).where(eq(s.vendorAssignments.id, graph.workbooks[0]!.assignmentId));
    const sent: OutgoingEmail[] = [];
    setEmailTransportForTests({ async send(m) { sent.push(m); return { id: `m${sent.length}` }; } });
    process.env.APP_BASE_URL = 'https://bhq.example.test';
    process.env.RESEND_API_KEY = 're_test';

    await updateWorkbook(db, graph.master.id, { publish: true } as never, actor, {} as never);
    expect(sent).toHaveLength(0); // version 1: nothing changed yet
    await new Promise((r) => setTimeout(r, 15));
    // before any change the vendor file has no yellow cells
    const before = await getVendorSheetDocument(db, abbUser, graph.workbooks[0]!.id, graph.sheet.id);
    expect(before.changed).toEqual([]);

    await setCell(db, graph.row.id, graph.col.id, { value: '1234' } as never, actor);
    await updateWorkbook(db, graph.master.id, { publish: true } as never, actor, {} as never);
    expect(sent).toHaveLength(1);
    const m = sent[0]!;
    expect(m.to).toEqual(['purchasing@abb-corp.org']);
    expect(m.cc).toEqual(['boss@abb-corp.org']);
    expect(m.html).toContain('1234');
    expect(m.html).toContain('Offered price');
    expect(m.html).toContain(`/vendor/workbooks/${graph.workbooks[0]!.id}`);
    expect(m.html).toContain('#fed7aa');
    const versions = await db.select().from(s.schemaVersions).where(eq(s.schemaVersions.masterWorkbookId, graph.master.id));
    expect(versions.map((v) => v.version).sort()).toEqual([1, 2]);

    const vendorDoc = await getVendorSheetDocument(db, abbUser, graph.workbooks[0]!.id, graph.sheet.id);
    expect(vendorDoc.changed).toHaveLength(1);
    expect(vendorDoc.changeColour).toBe('#fff9c4');
    const masterDoc = await getSheetDocument(db, graph.sheet.id);
    expect(masterDoc.changed).toHaveLength(1);

    // hidden from vendors: no mail content and no yellow cell for them
    await db.update(s.masterColumns).set({ visibleToVendors: false }).where(eq(s.masterColumns.id, graph.col.id));
    await new Promise((r) => setTimeout(r, 15));
    await setCell(db, graph.row.id, graph.col.id, { value: '9999' } as never, actor);
    await updateWorkbook(db, graph.master.id, { publish: true } as never, actor, {} as never);
    expect(sent).toHaveLength(1);
    expect((await getVendorSheetDocument(db, abbUser, graph.workbooks[0]!.id, graph.sheet.id)).changed).toEqual([]);
    delete process.env.APP_BASE_URL;
    delete process.env.RESEND_API_KEY;
  });
});

describe('time since last touched and vendor names per status', () => {
  it('formats idle time', async () => {
    const { formatIdle } = await import('../shared/idle.js');
    const now = new Date('2026-12-06T12:00:00Z');
    expect(formatIdle('2026-12-06T11:59:40Z', now)).toBe('just now');
    expect(formatIdle('2026-12-06T11:53:00Z', now)).toBe('7 m');
    expect(formatIdle('2026-12-06T06:48:00Z', now)).toBe('5 h 12 m');
    expect(formatIdle('2026-12-02T08:00:00Z', now)).toBe('4 d 4 h');
  });

  it('reports the last vendor and Admin touch per active file, longest untouched first', async () => {
    const { idleReport } = await import('../server/services/reports.js');
    const { eq } = await import('drizzle-orm');
    const old = new Date('2026-01-01T00:00:00Z');
    await db.update(s.vendorWorkbooks).set({ lastActivityAt: old }).where(eq(s.vendorWorkbooks.id, graph.workbooks[0]!.id));
    await db.insert(s.activityLogs).values({ action: 'test.admin', entityType: 'vendor_workbook', actorRole: 'ADMIN', vendorWorkbookId: graph.workbooks[0]!.id, vendorId: basics.abb.id, createdAt: new Date('2026-02-01T00:00:00Z') });
    const rep = await idleReport(db, new Date('2026-12-06T00:00:00Z'));
    const row = rep.rows.find((r) => r.vendorWorkbookId === graph.workbooks[0]!.id)!;
    expect(row.lastVendorAt).toBe(old.toISOString());
    expect(row.lastAdminAt).toBe('2026-02-01T00:00:00.000Z');
    expect(new Date(row.lastTouchedAt).getTime()).toBeGreaterThanOrEqual(new Date('2026-02-01T00:00:00Z').getTime());
    expect(rep.rows.map((r) => r.lastTouchedAt)).toEqual([...rep.rows.map((r) => r.lastTouchedAt)].sort());
    expect((await call('/api/admin/reports/idle', adminCookie)).status).toBe(200);
    expect((await call('/api/admin/reports/idle', abbCookie)).status).toBeGreaterThanOrEqual(401);
  });

  it('lists vendor names with their status in the comparison overview', async () => {
    const { comparisonOverview } = await import('../server/services/comparison.js');
    const rows = await comparisonOverview(db, {});
    const r = rows.find((x) => x.masterWorkbookId === graph.master.id)!;
    expect(r.vendors.map((v) => v.name)).toContain('ABB');
    expect(r.vendors.find((v) => v.name === 'ABB')!.status).toBe('NOT_STARTED');
  });
});

describe('Excel-style comparison grid', () => {
  it('shows the frozen columns and each vendor\'s last 3 filled cells', async () => {
    const { eq } = await import('drizzle-orm');
    const { compareWorkbook } = await import('../server/services/comparison.js');
    const item = (await db.insert(s.masterColumns).values({ sheetId: graph.sheet.id, header: 'Item', position: 0, owner: 'MASTER', introducedVersion: 1 }).returning())[0]!;
    const extra = [];
    for (let i = 2; i <= 6; i++) extra.push((await db.insert(s.masterColumns).values({ sheetId: graph.sheet.id, header: `C${i}`, position: i, owner: 'MASTER', introducedVersion: 1 }).returning())[0]!);
    await db.update(s.masterSheets).set({ config: { merges: [], freezeRows: 0, freezeColumns: 1 } as never }).where(eq(s.masterSheets.id, graph.sheet.id));
    await db.insert(s.masterCells).values({ sheetId: graph.sheet.id, rowId: graph.row.id, columnId: item.id, value: 'Cable' });
    const vals = ['a', null, 'c', 'd', 'e'];
    for (const [i, c] of extra.entries()) if (vals[i] !== null) await db.insert(s.masterCells).values({ sheetId: graph.sheet.id, rowId: graph.row.id, columnId: c.id, value: vals[i] });
    const cmp = await compareWorkbook(db, graph.master.id, {});
    const g = cmp.grid[0]!;
    expect(g.frozenHeaders).toEqual(['Item']);
    expect(g.frozenFallback).toBe(false);
    const row = g.rows.find((r) => r.frozen[0] === 'Cable')!;
    expect(row.vendors[0]!.map((c) => c.v)).toEqual(['a', 'c', 'd', 'e']); // up to 5 are sent; the page shows the last N (1-5)
    // every cell says which column it is and its response version, so the Admin can correct it in the comparison
    expect(row.vendors[0]!.every((c) => typeof c.columnId === 'string' && c.ver === 0 && typeof c.editable === 'boolean')).toBe(true);
  });
});

describe('rows complete only with "Point closed" written by the Admin', () => {
  it('counts closed rows per vendor, rejects the vendor\'s own "Point closed", and gates final approval', async () => {
    const { and, eq } = await import('drizzle-orm');
    const { compareWorkbook } = await import('../server/services/comparison.js');
    const { reviewVendorWorkbook } = await import('../server/services/vendor-review.js');
    const status = (await db.insert(s.masterColumns).values({ sheetId: graph.sheet.id, header: 'Status', position: 20, owner: 'VENDOR', introducedVersion: 1 }).returning())[0]!;
    const wb = graph.workbooks[0]!;
    const [vs] = await db.select().from(s.vendorSheets).where(and(eq(s.vendorSheets.vendorWorkbookId, wb.id), eq(s.vendorSheets.masterSheetId, graph.sheet.id)));
    const put = (value: string) => db.insert(s.vendorResponses).values({ vendorSheetId: vs!.id, masterSheetId: graph.sheet.id, masterRowId: graph.row.id, masterColumnId: status.id, value }).returning();
    const [resp] = await put('Pending reply');
    const mine = async () => (await compareWorkbook(db, graph.master.id, {})).vendors.find((v) => v.vendorWorkbookId === wb.id)!;
    let v = await mine();
    expect(v.rowsTotal).toBeGreaterThan(0);
    expect(v.rowsClosed).toBe(0);
    const admin = { id: basics.admin.id, role: 'ADMIN' } as never;
    const meta = { ip: null, userAgent: null, requestId: 'r' } as never;
    await expect(reviewVendorWorkbook(db, admin, wb.id, { action: 'approve' }, meta)).rejects.toThrow(/Point closed/);

    await db.update(s.vendorResponses).set({ value: 'Point closed' }).where(eq(s.vendorResponses.id, resp!.id));
    v = await mine();
    expect(v.rowsClosed).toBe(v.rowsTotal); // no history = master / Admin content
    // the vendor typing it themselves does not close the row
    await db.insert(s.cellChangeHistory).values({ scope: 'VENDOR', masterWorkbookId: graph.master.id, vendorWorkbookId: wb.id, sheetId: graph.sheet.id, rowId: graph.row.id, columnId: status.id, oldValue: null, newValue: 'Point closed', changedByRole: 'VENDOR_MEMBER' });
    v = await mine();
    expect(v.rowsClosed).toBe(0);
    // ...and a later Admin write does
    await db.insert(s.cellChangeHistory).values({ scope: 'VENDOR', masterWorkbookId: graph.master.id, vendorWorkbookId: wb.id, sheetId: graph.sheet.id, rowId: graph.row.id, columnId: status.id, oldValue: 'Point closed', newValue: 'Point closed', changedByRole: 'ADMIN' });
    v = await mine();
    expect(v.rowsClosed).toBe(v.rowsTotal);
    const g = (await compareWorkbook(db, graph.master.id, {})).grid[0]!;
    expect(g.styles).toBeTypeOf('object');
  });
});

describe('Admin review column in Compare', () => {
  it('adds one column per worksheet, saves per-vendor Admin text, counts "Point closed", and shows it read-only in the vendor file', async () => {
    const { and, eq } = await import('drizzle-orm');
    const { compareWorkbook } = await import('../server/services/comparison.js');
    const { addReviewColumn, ensureReviewColumn } = await import('../server/services/review-columns.js');
    const { saveAdminVendorResponses } = await import('../server/services/vendor-review.js');
    const admin = { id: basics.admin.id, role: 'ADMIN' } as never;
    const meta = { ip: null, userAgent: null, requestId: 'r' } as never;
    expect((await addReviewColumn(db, admin, graph.master.id, 'Admin review', meta)).added).toBe(1);
    expect((await ensureReviewColumn(db, admin, graph.master.id, meta, 'admin')).added).toBe(0); // the automatic step adds one only when there is none
    const wb = graph.workbooks[0]!;
    let cmp = await compareWorkbook(db, graph.master.id, {});
    const g = cmp.grid[0]!;
    expect(g.review?.header).toBe('Admin review');
    const row = g.rows.find((r) => r.rowId === graph.row.id)!;
    expect(row.reviews![0]).toEqual({ v: null, ver: 0 });
    // the Admin comments, then closes
    await saveAdminVendorResponses(db, admin, wb.id, graph.sheet.id, { edits: [{ rowId: graph.row.id, columnId: g.review!.columnId, value: 'Please confirm the delivery date', expectedVersion: 0 }] }, meta);
    cmp = await compareWorkbook(db, graph.master.id, {});
    let v = cmp.vendors.find((x) => x.vendorWorkbookId === wb.id)!;
    expect(v.rowsClosed).toBe(0);
    expect(cmp.grid[0]!.rows.find((r) => r.rowId === graph.row.id)!.reviews![0]).toMatchObject({ v: 'Please confirm the delivery date', ver: 1 });
    await saveAdminVendorResponses(db, admin, wb.id, graph.sheet.id, { edits: [{ rowId: graph.row.id, columnId: g.review!.columnId, value: 'Point closed', expectedVersion: 1 }] }, meta);
    cmp = await compareWorkbook(db, graph.master.id, {});
    v = cmp.vendors.find((x) => x.vendorWorkbookId === wb.id)!;
    expect(v.rowsClosed).toBe(v.rowsTotal);
    // saved in the database against this vendor's workbook only
    const [vs] = await db.select().from(s.vendorSheets).where(and(eq(s.vendorSheets.vendorWorkbookId, wb.id), eq(s.vendorSheets.masterSheetId, graph.sheet.id)));
    const saved = await db.select().from(s.vendorResponses).where(and(eq(s.vendorResponses.vendorSheetId, vs!.id), eq(s.vendorResponses.masterColumnId, g.review!.columnId)));
    expect(saved.map((x) => x.value)).toEqual(['Point closed']);
    // the vendor sees the column and the Admin's text, but cannot edit it
    const vd = await call(`/api/vendor/workbooks/${wb.id}/sheets/${graph.sheet.id}/document`, abbCookie);
    expect(vd.status).toBe(200);
    const doc = vd.body.document;
    const ci = doc.columns.findIndex((c: any) => c.id === g.review!.columnId);
    expect(ci).toBeGreaterThanOrEqual(0);
    expect(doc.cells.find((c: any) => c.c === ci)?.v).toBe('Point closed');
    expect(doc.cells.find((c: any) => c.c === ci)?.p).toBeUndefined(); // not an input cell
  });

  it('keeps the review flag when the master worksheet is saved from the editor', async () => {
    const { getSheetDocument, saveSheetDocument } = await import('../server/services/sheet-document.js');
    const admin = { id: basics.admin.id, role: 'ADMIN' } as never;
    const meta = { ip: null, userAgent: null, requestId: 'r' } as never;
    const doc = await getSheetDocument(db, graph.sheet.id);
    const col = doc.columns.find((c) => c.adminReview)!;
    expect(col).toBeTruthy();
    const columns = doc.columns.map((c) => ({ ...c, ...(c.id === col.id ? { header: 'Admin comments' } : {}) }));
    await saveSheetDocument(db, graph.sheet.id, { baseRevision: doc.revision, columns, rows: doc.rows, cells: [], styles: doc.styles, config: doc.config }, admin, meta);
    const after = await getSheetDocument(db, graph.sheet.id);
    expect(after.columns.find((c) => c.id === col.id)).toMatchObject({ header: 'Admin comments', adminReview: true });
  });

  it('lets the Admin add any number of Admin columns, copy the previous one with its text, and undo them one at a time', async () => {
    const { and, eq } = await import('drizzle-orm');
    const { getSheetDocument } = await import('../server/services/sheet-document.js');
    const { addReviewColumn, undoReviewColumn, ensureReviewColumn } = await import('../server/services/review-columns.js');
    const admin = { id: basics.admin.id, role: 'ADMIN' } as never;
    const meta = { ip: null, userAgent: null, requestId: 'r' } as never;
    const count = async (flag: 'adminReview' | 'vendorComment') => (await getSheetDocument(db, graph.sheet.id)).columns.filter((c) => c[flag]).length;
    const first = (await getSheetDocument(db, graph.sheet.id)).columns.find((c) => c.adminReview)!;
    expect(await count('adminReview')).toBe(1);
    // a vendor column can be added without any Admin action, once (the automatic step on "send back")
    expect((await ensureReviewColumn(db, admin, graph.master.id, meta, 'vendor')).added).toBe(1);
    expect((await ensureReviewColumn(db, admin, graph.master.id, meta, 'vendor')).added).toBe(0);
    // new empty column, then a copy of the one before it
    expect((await addReviewColumn(db, admin, graph.master.id, 'Round 2', meta, 'admin', 'new')).added).toBe(1);
    expect(await count('adminReview')).toBe(2);
    expect((await addReviewColumn(db, admin, graph.master.id, 'Round 3', meta, 'admin', 'copy')).added).toBe(1);
    const cols = (await getSheetDocument(db, graph.sheet.id)).columns.filter((c) => c.adminReview);
    expect(cols).toHaveLength(3);
    const copyOfRound2 = await db.select().from(s.vendorResponses).where(and(eq(s.vendorResponses.masterColumnId, cols[2]!.id)));
    expect(copyOfRound2).toHaveLength(0); // Round 2 was empty, so is its copy
    const copyFirst = await addReviewColumn(db, admin, graph.master.id, undefined, meta, 'admin', 'copy');
    expect(copyFirst.added).toBe(1);
    // undo removes one column at a time, newest first (Admin columns here; the vendor column was added before them)
    for (let n = 4; n > 1; n--) {
      expect(await count('adminReview')).toBe(n);
      expect((await undoReviewColumn(db, admin, graph.master.id, meta)).kind).toBe('admin');
    }
    expect(await count('adminReview')).toBe(1);
    expect((await getSheetDocument(db, graph.sheet.id)).columns.find((c) => c.adminReview)!.id).toBe(first.id);
    expect((await undoReviewColumn(db, admin, graph.master.id, meta)).kind).toBe('vendor');
    expect(await count('vendorComment')).toBe(0);
  });
});

describe('worksheet display rules', () => {
  it('recognises only "Point closed" (any case) and styles them Calibri, green, centred', async () => {
    const { isOkWord } = await import('../shared/ok-words.js');
    const { normaliseDocument } = await import('../src/live/sheet/adapter.js');
    for (const w of ['Point closed', 'POINT CLOSED', ' point closed ']) expect(isOkWord(w)).toBe(true);
    for (const w of ['Noted', 'Agreed', 'Noted for compliance', 'Not point closed', 'closed', '', null, 5]) expect(isOkWord(w)).toBe(false);
    const doc = normaliseDocument({ sheetId: 's', name: 'S', revision: 0, columns: [], rows: [], cells: [{ r: 3, c: 3, v: 'POINT closed', s: 'a' }, { r: 3, c: 4, v: 'x', s: 'a' }, { r: 0, c: 3, v: 'Title', s: 'a' }, { r: 5, c: 0, v: 'side', s: 'a' }], styles: { a: { ff: 'Arial', fs: 12 } }, config: { merges: [], freezeRows: 1, freezeColumns: 1 } } as never);
    expect(doc.styles[doc.cells[0]!.s!]).toMatchObject({ ff: 'Calibri', ht: 2, bg: { rgb: '#dcfce7' }, fs: 9 });
    expect(doc.styles[doc.cells[1]!.s!]).toMatchObject({ ff: 'Calibri', fs: 9 }); // outside the frozen part: always 9
    expect(doc.styles[doc.cells[2]!.s!]).toMatchObject({ ff: 'Calibri', fs: 9 }); // frozen row: Calibri 9 too
    expect(doc.styles[doc.cells[3]!.s!]).toMatchObject({ ff: 'Calibri', fs: 9 }); // frozen column: Calibri 9 too
  });
});

describe('rounds: columns, locks and positions', () => {
  it('adds the new column right after the last filled column, one pair of columns per round, and locks earlier vendor columns for the vendor', async () => {
    const { and, eq, isNull } = await import('drizzle-orm');
    const { getSheetDocument } = await import('../server/services/sheet-document.js');
    const { addReviewColumn, ensureReviewColumn, undoReviewColumn } = await import('../server/services/review-columns.js');
    const admin = { id: basics.admin.id, role: 'ADMIN' } as never;
    const meta = { ip: null, userAgent: null, requestId: 'r' } as never;
    while ((await undoReviewColumn(db, admin, graph.master.id, meta)).removed) { /* start clean */ }
    // two empty columns at the end, as in a worksheet with blank spare columns
    const cols0 = await db.select().from(s.masterColumns).where(and(eq(s.masterColumns.sheetId, graph.sheet.id), isNull(s.masterColumns.archivedAt)));
    const last = cols0.reduce((m, c) => Math.max(m, c.position), -1);
    for (let i = 1; i <= 2; i++) await db.insert(s.masterColumns).values({ sheetId: graph.sheet.id, header: '', position: last + i, dataType: 'TEXT', owner: 'MASTER', isRequired: false, width: 100, visibleToVendors: true, options: {}, introducedVersion: 1 } as never);
    expect((await addReviewColumn(db, admin, graph.master.id, 'V1', meta, 'vendor')).added).toBe(1);
    const doc = await getSheetDocument(db, graph.sheet.id);
    const v1 = doc.columns.findIndex((c) => c.vendorComment);
    expect(doc.columns[v1 - 1]!.header.trim()).not.toBe(''); // right after a column that has content
    expect(doc.columns.slice(v1 + 1).every((c) => c.header.trim() === '' && !c.vendorComment)).toBe(true); // the empty ones come after it
    // round rules: a second vendor column only after an Admin column
    expect((await ensureReviewColumn(db, admin, graph.master.id, meta, 'vendor', 'after-other')).added).toBe(0); // no Admin column yet
    expect((await ensureReviewColumn(db, admin, graph.master.id, meta, 'admin', 'missing')).added).toBe(1);
    expect((await ensureReviewColumn(db, admin, graph.master.id, meta, 'vendor', 'after-other')).added).toBe(1);
    expect((await ensureReviewColumn(db, admin, graph.master.id, meta, 'vendor', 'after-other')).added).toBe(0); // not twice in a row
    expect((await ensureReviewColumn(db, admin, graph.master.id, meta, 'admin', 'after-other')).added).toBe(1);
    expect((await getSheetDocument(db, graph.sheet.id)).columns.filter((c) => c.vendorComment)).toHaveLength(2);
    while ((await undoReviewColumn(db, admin, graph.master.id, meta)).removed) { /* leave it clean */ }
  });
});

describe('columns for one vendor, and every added column in Compare', () => {
  it('a column added for one vendor is only in that vendor\'s file; Compare lists every added column in order', async () => {
    const { compareWorkbook } = await import('../server/services/comparison.js');
    const { getAdminVendorSheetDocument } = await import('../server/services/vendor-review.js');
    const { addReviewColumn, undoReviewColumn } = await import('../server/services/review-columns.js');
    const admin = { id: basics.admin.id, role: 'ADMIN' } as never;
    const meta = { ip: null, userAgent: null, requestId: 'r' } as never;
    while ((await undoReviewColumn(db, admin, graph.master.id, meta)).removed) { /* start clean */ }
    const wb = graph.workbooks[0]!;
    const stranger = '11111111-1111-4111-8111-111111111111';
    await addReviewColumn(db, admin, graph.master.id, 'For everyone', meta, 'admin', 'new');
    await addReviewColumn(db, admin, graph.master.id, 'For ABB only', meta, 'admin', 'new', [basics.abb.id]);
    await addReviewColumn(db, admin, graph.master.id, 'For someone else', meta, 'admin', 'new', [stranger]);
    await addReviewColumn(db, admin, graph.master.id, 'Vendor note', meta, 'vendor', 'new');
    const doc = await getAdminVendorSheetDocument(db, wb.id, graph.sheet.id);
    const names = doc.columns.filter((c) => c.adminReview || c.vendorComment).map((c) => c.header);
    expect(names).toEqual(['For everyone', 'For ABB only', 'Vendor note']); // the other vendor's column is not in this file
    const cmp = await compareWorkbook(db, graph.master.id, {});
    const g = cmp.grid[0]!;
    expect(g.added?.map((a) => a.header)).toEqual(['For everyone', 'For ABB only', 'For someone else', 'Vendor note']); // none hidden
    expect(g.added?.map((a) => a.forVendors)).toEqual([null, [basics.abb.id], [stranger], null]);
    const row = g.rows.find((r) => r.added)!;
    expect(row.added!.map((col) => col[0] === null)).toEqual([false, false, true, false]); // not applicable to ABB: empty cell
    while ((await undoReviewColumn(db, admin, graph.master.id, meta)).removed) { /* leave it clean */ }
  });
});
