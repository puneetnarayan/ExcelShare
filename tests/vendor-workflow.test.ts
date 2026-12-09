import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics, userIdsOf } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let adminCookie: string;
let vendorCookie: string;
let siemensCookie: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  const method = init.method ?? 'GET';
  const headers = new Headers({
    host: 'bhq.example.test',
    'x-forwarded-proto': 'https',
  });
  if (init.cookie) headers.set('cookie', init.cookie);
  if (method !== 'GET') headers.set('origin', ORIGIN);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  const hit = resolveRoute(new URL(ORIGIN + path).pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  return hit.route.handle(
    new Request(ORIGIN + path, {
      method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }),
    openDb,
    hit.params,
  );
}
async function login(email: string, password: string) {
  const res = await call('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}
/** Admin call: returns { status, body }. */
async function admin(path: string, method = 'GET', body?: unknown) {
  const res = await call(path, {
    method,
    ...(body === undefined ? {} : { body }),
    cookie: adminCookie,
  });
  return { status: res.status, body: (await res.json()) as any };
}
const ok = async (p: ReturnType<typeof admin>, status = 200) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};


let abbId: string;
let siemensId: string;

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  const basics = await seedBasics(db);
  abbId = basics.abb.id;
  siemensId = basics.siemens.id;
  adminCookie = await login('admin@example.test', ADMIN_PASSWORD);
  vendorCookie = await login('user@abb.example.test', VENDOR_PASSWORD);
  siemensCookie = await login('user@siemens.example.test', VENDOR_PASSWORD);
});
afterAll(() => t.close());

const col = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), header: 'Col', dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, width: 120, choices: [] as string[], defaultValue: null, currency: null, validation: null, ...over });
const row = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), height: null, vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false, ...over });
const config = { merges: [], freezeRows: 0, freezeColumns: 0 };
const as = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await call(path, { method, cookie, ...(body === undefined ? {} : { body }) });
  return { status: res.status, body: (await res.json()) as any };
};

async function setup() {
  const catId = (await ok(admin('/api/admin/categories', 'POST', { code: `BHQ_W${randomUUID().slice(0, 4).toUpperCase()}`, name: 'Workflow' }), 201)).category.id as string;
  const b = await ok(admin('/api/admin/master-workbooks', 'POST', { name: `Flow ${randomUUID().slice(0, 5)}`, categoryId: catId }), 201);
  const sheetId = b.sheets[0].id as string;
  const cItem = col({ header: 'Item', owner: 'MASTER' });
  const cPrice = col({ header: 'Price', owner: 'VENDOR', dataType: 'NUMBER', isRequired: true });
  const cMake = col({ header: 'Make', owner: 'VENDOR', dataType: 'SELECT', choices: ['ABB', 'Siemens'] });
  const cSecret = col({ header: 'Margin', owner: 'MASTER', visibleToVendors: false });
  const cNote = col({ header: 'Closure', owner: 'VENDOR' });
  const rOpen = row();
  const doc = {
    baseRevision: 0,
    columns: [cItem, cPrice, cMake, cSecret, cNote],
    rows: [rOpen],
    cells: [
      { r: 0, c: 0, v: 'Cable' },
      { r: 0, c: 3, v: 'SECRET 42%' },
    ],
    styles: {},
    config,
  };
  await ok(admin(`/api/admin/sheets/${sheetId}/document`, 'PUT', doc));
  const masterId = b.workbook.id as string;
  const r = await ok(admin(`/api/admin/master-workbooks/${masterId}/assignments`, 'POST', { vendorIds: [abbId, siemensId], userIds: await userIdsOf(db, [abbId, siemensId]) }));
  const wbOf = (code: string) => (r.assignments as any[]).find((a) => a.vendorCode === code).vendorWorkbookId as string;
  return { masterId, sheetId, cItem, cPrice, cMake, cSecret, cNote, rOpen, abbWb: wbOf('ABB'), sieWb: wbOf('SIEMENS') };
}
const vput = (cookie: string, wb: string, sheet: string, edits: unknown[]) => as(cookie, `/api/vendor/workbooks/${wb}/sheets/${sheet}/responses`, 'PUT', { edits });
const aput = (wb: string, sheet: string, edits: unknown[]) => as(adminCookie, `/api/admin/vendor-workbooks/${wb}/sheets/${sheet}/responses`, 'PUT', { edits });
/** Final approval needs the row to end in "Point closed", written by the Admin in the Admin column (added automatically when the vendor submits). */
const closeRow = async (f: { abbWb: string; sheetId: string; rOpen: { id: string }; cNote: { id: string } }) => {
  const cols = await db.select().from(s.masterColumns).where(eq(s.masterColumns.sheetId, f.sheetId));
  const review = cols.filter((c) => !c.archivedAt && (c.options as { adminReview?: boolean } | null)?.adminReview === true).sort((a, b) => b.position - a.position)[0]; // the latest Admin column
  return aput(f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: (review ?? f.cNote).id, value: 'Point closed', expectedVersion: 0 }]);
};
const masterCellRows = async () => JSON.stringify((await db.select().from(s.masterCells)).map((c) => [c.id, c.value, c.version]));
const logActions = async () => (await db.select().from(s.activityLogs)).map((l) => l.action);

describe('Phase 6: vendor editing, submission and review', () => {
  it('lets the vendor save a draft, continue later, and enforces mandatory fields and dropdowns', async () => {
    const f = await setup();
    const bad = await vput(vendorCookie, f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cMake.id, value: 'Hitachi', expectedVersion: 0 }]);
    expect(bad.status).toBe(422); // not in the dropdown
    const bad2 = await vput(vendorCookie, f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cPrice.id, value: 'abc', expectedVersion: 0 }]);
    expect(bad2.status).toBe(422); // not a number
    const draft = await vput(vendorCookie, f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cMake.id, value: 'ABB', expectedVersion: 0 }]);
    expect(draft.status).toBe(200);
    // mandatory price still empty: submit refused, nothing changes
    const refused = await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/submit`, 'POST');
    expect(refused.status).toBe(409);
    expect(refused.body.error?.details?.missingCount ?? refused.body.details?.missingCount).toBe(1);
    // "continue later": a fresh read returns the draft
    const d = (await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`)).body.document;
    expect(d.cells.find((c: any) => c.c === 2)?.v).toBe('ABB');
    expect((await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}`)).body.workbook.status).toBe('IN_PROGRESS');
  });

  it('submits, then the workbook is read-only for the vendor', async () => {
    const f = await setup();
    await ok(Promise.resolve(vput(vendorCookie, f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cPrice.id, value: 10, expectedVersion: 0 }])));
    const sub = await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/submit`, 'POST');
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    const after = (await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}`)).body.workbook;
    expect(after).toMatchObject({ status: 'SUBMITTED', canEdit: false });
    expect((await vput(vendorCookie, f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cPrice.id, value: 11 }])).status).toBe(409);
    expect((await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/submit`, 'POST')).status).toBe(409);
  });

  it('lets the Admin approve (read-only afterwards) and keeps the history', async () => {
    const f = await setup();
    await vput(vendorCookie, f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cPrice.id, value: 10, expectedVersion: 0 }]);
    await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/submit`, 'POST');
    expect((await as(siemensCookie, `/api/admin/vendor-workbooks/${f.abbWb}/review`, 'POST', { action: 'approve' })).status).toBe(403);
    // not every row is closed yet: final approval is refused
    const early = await as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}/review`, 'POST', { action: 'approve' });
    expect(early.status).toBe(409);
    expect(early.body.error.message).toMatch(/Point closed/);
    expect((await closeRow(f)).status).toBe(200);
    const r = await as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}/review`, 'POST', { action: 'approve', comment: 'Looks good' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.status).toBe('ACCEPTED');
    const detail = (await as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}`)).body.workbook;
    expect(detail.status).toBe('ACCEPTED');
    expect(detail.submissions[0]).toMatchObject({ round: 1, status: 'ACCEPTED', reviewComment: 'Looks good' });
    expect((await vput(vendorCookie, f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cPrice.id, value: 12 }])).status).toBe(409);
    // approving twice or approving a workbook that was never submitted is refused
    expect((await as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}/review`, 'POST', { action: 'approve' })).status).toBe(409);
    expect((await as(adminCookie, `/api/admin/vendor-workbooks/${f.sieWb}/review`, 'POST', { action: 'approve' })).status).toBe(409);
  });

  it('requests changes: reopens for that vendor, keeps every earlier answer, and a resubmission is a new round', async () => {
    const f = await setup();
    await vput(vendorCookie, f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cPrice.id, value: 10, expectedVersion: 0 }, { rowId: f.rOpen.id, columnId: f.cMake.id, value: 'ABB', expectedVersion: 0 }]);
    await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/submit`, 'POST');
    expect((await as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}/review`, 'POST', { action: 'reopen' })).status).toBe(422); // a reason is required
    const re = await as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}/review`, 'POST', { action: 'reopen', comment: 'Please lower the price' });
    expect(re.status, JSON.stringify(re.body)).toBe(200);
    const wb = (await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}`)).body.workbook;
    expect(wb).toMatchObject({ status: 'REOPENED', canEdit: true });
    expect(wb.review).toMatchObject({ status: 'REOPENED', comment: 'Please lower the price' });
    const doc = (await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`)).body.document;
    expect(doc.cells.find((c: any) => c.c === 1)?.v).toBe(10); // previous answers are still there
    expect(doc.cells.find((c: any) => c.c === 2)?.v).toBe('ABB');
    const price = doc.cells.find((c: any) => c.c === 1);
    expect((await vput(vendorCookie, f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cPrice.id, value: 8, expectedVersion: price.ver }])).status).toBe(200);
    const again = await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/submit`, 'POST');
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body.roundNumber).toBe(2);
    const hist = (await as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}`)).body.workbook.submissions;
    expect(hist.map((h: any) => [h.round, h.status])).toEqual([[2, 'SUBMITTED'], [1, 'REOPENED']]);
    expect(hist[1].reopenReason).toBe('Please lower the price');
    // the other vendor was never affected
    expect((await as(siemensCookie, `/api/vendor/workbooks/${f.sieWb}`)).body.workbook.status).toBe('NOT_STARTED');
    // an approved workbook can also be reopened
    await closeRow(f);
    await ok(Promise.resolve(as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}/review`, 'POST', { action: 'approve' })));
    expect((await as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}/review`, 'POST', { action: 'reopen', comment: 'One more fix' })).status).toBe(200);
  });

  it('lets the Admin open any vendor workbook with every column visible and every cell editable', async () => {
    const f = await setup();
    const d = (await as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}/sheets/${f.sheetId}/document`)).body.document;
    expect(d.columns.filter((c: any) => !c.vendorComment && !c.adminReview).map((c: any) => c.header)).toEqual(['Item', 'Price', 'Make', 'Margin', 'Closure']); // the hidden column too (the added comment columns come on top)
    expect(d.canEdit).toBe(true);
    expect(d.columns.filter((c: any) => !c.adminReview).every((c: any) => c.owner === 'VENDOR' && c.visibleToVendors)).toBe(true);
    expect((await as(vendorCookie, '/api/admin/vendor-workbooks/' + f.abbWb)).status).toBe(403);
    expect((await as(vendorCookie, `/api/admin/vendor-workbooks/${f.abbWb}/sheets/${f.sheetId}/document`)).status).toBe(403);
  });

  it('saves Admin edits (incl. cells locked or hidden for vendors) only in that vendor workbook', async () => {
    const f = await setup();
    const masterBefore = await masterCellRows();
    // locked master cell (Item) and hidden cell (Margin) edited in ABB's workbook; also in SUBMITTED state
    await vput(vendorCookie, f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cPrice.id, value: 5, expectedVersion: 0 }]);
    await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/submit`, 'POST');
    const save = await aput(f.abbWb, f.sheetId, [
      { rowId: f.rOpen.id, columnId: f.cItem.id, value: 'Cable (ABB spec)', expectedVersion: 0 },
      { rowId: f.rOpen.id, columnId: f.cSecret.id, value: 'ADMIN NOTE 7', expectedVersion: 0 },
      { rowId: f.rOpen.id, columnId: f.cPrice.id, value: 6, expectedVersion: 1 },
    ]);
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    expect(save.body.result.saved).toBe(3);
    // master untouched
    expect(await masterCellRows()).toBe(masterBefore);
    expect(JSON.stringify((await ok(admin(`/api/admin/sheets/${f.sheetId}/document`))))).not.toContain('ADMIN NOTE');
    // Siemens' workbook unaffected, for the vendor and for the Admin
    const sieAdmin = (await as(adminCookie, `/api/admin/vendor-workbooks/${f.sieWb}/sheets/${f.sheetId}/document`)).body.document;
    expect(JSON.stringify(sieAdmin)).not.toContain('ABB spec');
    expect(JSON.stringify(sieAdmin)).not.toContain('ADMIN NOTE');
    // ABB's vendor sees the Admin's change on the locked cell, read-only; never the hidden one
    const vdoc = (await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`)).body.document;
    expect(vdoc.cells.find((c: any) => c.c === 0)?.v).toBe('Cable (ABB spec)');
    expect(JSON.stringify(vdoc)).not.toContain('ADMIN NOTE');
    // the Admin's view shows all of it, and the status stayed SUBMITTED
    const adoc = (await as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}/sheets/${f.sheetId}/document`)).body.document;
    expect(adoc.cells.find((c: any) => c.c === 3)?.v).toBe('ADMIN NOTE 7');
    expect(adoc.cells.find((c: any) => c.c === 1)?.v).toBe(6);
    expect((await as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}`)).body.workbook.status).toBe('SUBMITTED');
    // Admin edits still respect value rules
    expect((await aput(f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cMake.id, value: 'Hitachi', expectedVersion: 0 }])).status).toBe(422);
    // and the vendor still cannot edit the locked cell
    await ok(Promise.resolve(as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}/review`, 'POST', { action: 'reopen', comment: 'check' })));
    expect((await vput(vendorCookie, f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cItem.id, value: 'hack', expectedVersion: 1 }])).status).toBe(403);
  });

  it('records the workflow in the audit log and the cell history', async () => {
    const actions = await logActions();
    for (const a of ['vendor_responses.saved', 'vendor_workbook.submitted', 'vendor_workbook.approved', 'vendor_workbook.reopened', 'vendor_responses.admin_saved']) expect(actions, a).toContain(a);
    const hist = await db.select().from(s.cellChangeHistory);
    expect(hist.some((h) => h.scope === 'VENDOR' && h.changedByRole === 'ADMIN')).toBe(true);
    expect(hist.some((h) => h.scope === 'VENDOR' && h.changedByRole === 'VENDOR_MEMBER')).toBe(true);
  });

  it('keeps the Preview safeguard for Admin edits and reviews of non-TEST_ vendor workbooks', async () => {
    const f = await setup();
    const prev = process.env.VERCEL_ENV;
    process.env.VERCEL_ENV = 'preview';
    try {
      expect((await aput(f.abbWb, f.sheetId, [{ rowId: f.rOpen.id, columnId: f.cItem.id, value: 'x', expectedVersion: 0 }])).status).toBe(403);
      expect((await as(adminCookie, `/api/admin/vendor-workbooks/${f.abbWb}/review`, 'POST', { action: 'approve' })).status).toBe(403);
    } finally {
      if (prev === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prev;
    }
  });
});
