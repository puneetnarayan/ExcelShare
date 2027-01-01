import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let adminCookie: string;
let vendorCookie: string;
let categoryId: string;
let siemensCookie: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(path: string, init: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const method = init.method ?? 'GET';
  const headers = new Headers({
    host: 'bhq.example.test',
    'x-forwarded-proto': 'https',
  });
  if (init.cookie) headers.set('cookie', init.cookie);
  for (const [k, v] of Object.entries(init.headers ?? {})) headers.set(k, v);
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
  categoryId = (await ok(admin('/api/admin/categories', 'POST', { code: 'BHQ_PLC', name: 'PLC' }), 201)).category.id;
});
afterAll(() => t.close());

const col = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  header: 'Col',
  dataType: 'TEXT',
  owner: 'MASTER',
  isRequired: false,
  visibleToVendors: true,
  width: 120,
  choices: [] as string[],
  defaultValue: null,
  currency: null,
  validation: null,
  ...over,
});
const row = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  height: null,
  vendorEditable: null,
  isRequired: false,
  allowVendorDelete: false,
  isLocked: false,
  ...over,
});
const config = { merges: [], freezeRows: 0, freezeColumns: 0 };
const save = (sheetId: string, doc: Record<string, unknown>) => admin(`/api/admin/sheets/${sheetId}/document`, 'PUT', doc);

const as = async (cookie: string, path: string, method = 'GET', body?: unknown, extraHeaders?: Record<string, string>) => {
  const res = await call(path, {
    method,
    cookie,
    ...(extraHeaders ? { headers: extraHeaders } : {}),
    ...(body === undefined ? {} : { body }),
  });
  if (res.status === 304) return { status: 304, body: null as any, etag: res.headers.get('etag') };
  return { status: res.status, body: (await res.json()) as any, etag: res.headers.get('etag') };
};

/** One master sheet that exercises every permission rule, plus ABB and Siemens vendor workbooks on it. */
async function fixture() {
  const b = await ok(
    admin('/api/admin/master-workbooks', 'POST', {
      name: `Perm ${randomUUID().slice(0, 6)}`,
      categoryId,
    }),
    201,
  );
  const sheetId = b.sheets[0].id as string;
  const masterWorkbookId = b.workbook.id as string;
  const cItem = col({ header: 'Item', owner: 'MASTER' });
  const cPrice = col({
    header: 'Price',
    owner: 'VENDOR',
    dataType: 'NUMBER',
    isRequired: true,
  });
  const cMake = col({
    header: 'Make',
    owner: 'VENDOR',
    dataType: 'SELECT',
    choices: ['ABB', 'Siemens'],
  });
  const cSecret = col({
    header: 'Internal margin',
    owner: 'MASTER',
    visibleToVendors: false,
  });
  const cNote = col({ header: 'Note', owner: 'VENDOR', dataType: 'TEXT' });
  const rOpen = row();
  const rLocked = row({ isLocked: true });
  const rForced = row({ vendorEditable: true }); // editable even in the master-owned column
  const rReq = row({ isRequired: true });
  const doc = {
    baseRevision: 0,
    columns: [cItem, cPrice, cMake, cSecret, cNote],
    rows: [rOpen, rLocked, rForced, rReq],
    cells: [
      { r: 0, c: 0, v: 'Cable', s: 's1' },
      { r: 1, c: 0, v: 'Lamp' },
      { r: 0, c: 3, v: 'TOP SECRET MARGIN 42%', f: '=B1*0.42' },
      { r: 0, c: 1, v: 99, f: '=A9*3' }, // master formula in an editable cell
      { r: 0, c: 4, v: 'hidden note', p: { visible: false } }, // hidden single cell
      { r: 1, c: 1, v: null, p: { vendorEditable: true } }, // cell override, but the ROW is locked -> still locked
      { r: 2, c: 0, v: 'Switch' },
      {
        r: 0,
        c: 2,
        v: null,
        p: { validation: { type: 'list', options: ['ABB'] } },
      }, // cell rule beats the column list
      { r: 3, c: 1, v: null, p: { required: false } }, // cell says not required although row+column are
      { r: 3, c: 4, v: null, p: { defaultValue: 'n/a' } },
    ],
    styles: { s1: { bl: 1 } },
    config: {
      merges: [{ r1: 0, r2: 0, c1: 3, c2: 4 }],
      freezeRows: 1,
      freezeColumns: 4,
    },
  };
  await ok(save(sheetId, doc));
  const mk = async (vendorId: string, vendorCode: string) => {
    const [assignment] = await db.insert(s.vendorAssignments).values({ masterWorkbookId, vendorId }).returning();
    const [vwb] = await db
      .insert(s.vendorWorkbooks)
      .values({
        assignmentId: assignment!.id,
        masterWorkbookId,
        vendorId,
        code: `BHQ_PLC_${vendorCode}_${randomUUID().slice(0, 8).toUpperCase()}`,
        name: `BHQ PLC ${vendorCode}`,
      })
      .returning();
    const members = await db.select({ userId: s.vendorMembers.userId }).from(s.vendorMembers).where(eq(s.vendorMembers.vendorId, vendorId));
    if (members.length) await db.insert(s.vendorWorkbookUsers).values(members.map((m) => ({ vendorWorkbookId: vwb!.id, userId: m.userId })));
    await db.insert(s.vendorSheets).values({
      vendorWorkbookId: vwb!.id,
      masterWorkbookId,
      masterSheetId: sheetId,
    });
    return vwb!.id;
  };
  return {
    sheetId,
    masterWorkbookId,
    abbWb: await mk(abbId, 'ABB'),
    siemensWb: await mk(siemensId, 'SIEMENS'),
    ids: {
      cItem,
      cPrice,
      cMake,
      cSecret,
      cNote,
      rOpen,
      rLocked,
      rForced,
      rReq,
    },
  };
}
const edit = (rowId: string, columnId: string, value: unknown, extra: Record<string, unknown> = {}) => ({
  rowId,
  columnId,
  value,
  ...extra,
});
const put = (cookie: string, wb: string, sheet: string, edits: unknown[]) =>
  as(cookie, `/api/vendor/workbooks/${wb}/sheets/${sheet}/responses`, 'PUT', {
    edits,
  });

describe('vendor view: what a vendor may see', () => {
  it('removes hidden columns and hidden cells entirely, and never sends master formulas', async () => {
    const f = await fixture();
    const res = await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`);
    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('TOP SECRET');
    expect(text).not.toContain('Internal margin');
    expect(text).not.toContain('hidden note');
    expect(text).not.toContain('0.42');
    expect(text).not.toContain('=A9*3'); // master formula in an editable cell is replaced by its value
    const d = res.body.document;
    expect(d.columns.map((c: any) => c.header)).toEqual(['Item', 'Price', 'Make', 'Note']);
    expect(d.config.merges).toEqual([]); // the merge touched a hidden column
    expect(d.config.freezeColumns).toBe(3);
    expect(d.canEdit).toBe(true);
    const price = d.cells.find((c: any) => c.r === 0 && c.c === 1);
    expect(price.v).toBe(99); // master value is the starting point for an editable cell
    expect(price.f).toBeUndefined();
  });

  it('pre-fills a configured default value and keeps vendor data separate from the master', async () => {
    const f = await fixture();
    const d = (await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`)).body.document;
    expect(d.cells.find((c: any) => c.r === 3 && c.c === 3).v).toBe('n/a');
  });

  it('lists only the signed-in vendor’s own workbooks, with the BHQ_PLC_VENDOR.xlsx file name', async () => {
    const f = await fixture();
    const mine = (await as(vendorCookie, '/api/vendor/workbooks')).body.workbooks as any[];
    expect(mine.some((w) => w.id === f.abbWb)).toBe(true);
    expect(mine.some((w) => w.id === f.siemensWb)).toBe(false);
    const w = mine.find((x) => x.id === f.abbWb);
    expect(w.fileName).toBe(`${w.code}.xlsx`);
    expect(w.packageCode).toBe('BHQ_PLC');
    expect(w.sheets).toHaveLength(1);
  });
});

describe('vendor isolation', () => {
  it('hides other vendors’ workbooks completely (404) on every endpoint', async () => {
    const f = await fixture();
    const base = `/api/vendor/workbooks/${f.siemensWb}`;
    expect((await as(vendorCookie, base)).status).toBe(404);
    expect((await as(vendorCookie, `${base}/sheets/${f.sheetId}/document`)).status).toBe(404);
    expect((await as(vendorCookie, `${base}/missing-required`)).status).toBe(404);
    expect((await put(vendorCookie, f.siemensWb, f.sheetId, [edit(f.ids.rOpen.id, f.ids.cNote.id, 'x')])).status).toBe(404);
    expect((await as(vendorCookie, `${base}/submit`, 'POST')).status).toBe(404);
  });

  it('rejects anonymous callers, rejects admins on vendor writes, and rejects vendors on admin APIs', async () => {
    const f = await fixture();
    const url = `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}`;
    expect((await call(`${url}/document`)).status).toBe(401);
    expect((await call(`${url}/responses`, { method: 'PUT', body: { edits: [] } })).status).toBe(401);
    expect(
      (
        await as(adminCookie, `${url}/responses`, 'PUT', {
          edits: [edit(f.ids.rOpen.id, f.ids.cNote.id, 'x')],
        })
      ).status,
    ).toBe(403);
    expect((await as(adminCookie, `${url}/document`)).status).toBe(200); // an Admin may look (read-only)
    expect((await as(vendorCookie, `/api/admin/sheets/${f.sheetId}/document`)).status).toBe(403);
    expect(
      (
        await as(vendorCookie, `/api/admin/sheets/${f.sheetId}/document`, 'PUT', {
          baseRevision: 1,
          columns: [],
          rows: [],
          cells: [],
          styles: {},
          config,
        })
      ).status,
    ).toBe(403);
  });
});

describe('vendor writes are enforced by the server', () => {
  it('accepts an allowed edit into vendor_responses only, leaving master_cells untouched', async () => {
    const f = await fixture();
    const before = await db.select().from(s.masterCells).where(eq(s.masterCells.sheetId, f.sheetId));
    const res = await put(vendorCookie, f.abbWb, f.sheetId, [
      edit(f.ids.rOpen.id, f.ids.cPrice.id, 120.5),
      edit(f.ids.rOpen.id, f.ids.cMake.id, 'ABB'),
    ]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.result.saved).toBe(2);
    const after = await db.select().from(s.masterCells).where(eq(s.masterCells.sheetId, f.sheetId));
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
    const stored = await db.select().from(s.vendorResponses);
    expect(stored.filter((x) => x.masterSheetId === f.sheetId)).toHaveLength(2);
    // ABB's answers never show up for Siemens
    const siemens = (await as(siemensCookie, `/api/vendor/workbooks/${f.siemensWb}/sheets/${f.sheetId}/document`)).body.document;
    expect(siemens.cells.find((c: any) => c.r === 0 && c.c === 1).v).toBe(99);
    const mine = (await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`)).body.document;
    expect(mine.cells.find((c: any) => c.r === 0 && c.c === 1)).toMatchObject({
      v: 120.5,
      ver: 1,
    });
    const wb = await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.id, f.abbWb));
    expect(wb[0]?.status).toBe('IN_PROGRESS');
  });

  it('refuses locked and master-owned cells (403) and writes nothing from a rejected batch', async () => {
    const f = await fixture();
    const { cItem, cPrice, cNote, cMake, rOpen, rLocked, rForced } = f.ids;
    // master-owned column
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rOpen.id, cItem.id, 'hacked')])).status).toBe(403);
    // locked row beats a cell-level override and a vendor-owned column
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rLocked.id, cPrice.id, 1)])).status).toBe(403);
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rLocked.id, cNote.id, 'x')])).status).toBe(403);
    // a row forced editable opens the master-owned column
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rForced.id, cItem.id, 'Switch X')])).status).toBe(200);
    // batch with one bad cell -> nothing applied
    const mixed = await put(vendorCookie, f.abbWb, f.sheetId, [edit(rOpen.id, cMake.id, 'ABB'), edit(rOpen.id, cItem.id, 'nope')]);
    expect(mixed.status).toBe(403);
    const rows = (await db.select().from(s.vendorResponses)).filter((x) => x.masterSheetId === f.sheetId);
    expect(rows.map((x) => x.value)).toEqual(['Switch X']);
  });

  it('treats hidden columns, hidden cells and foreign ids as not found', async () => {
    const f = await fixture();
    const { cSecret, cNote, rOpen } = f.ids;
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rOpen.id, cSecret.id, 'x')])).status).toBe(404);
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rOpen.id, cNote.id, 'x')])).status).toBe(404); // hidden cell (0,4)
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(randomUUID(), cNote.id, 'x')])).status).toBe(404);
    const other = await fixture();
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(other.ids.rOpen.id, other.ids.cPrice.id, 1)])).status).toBe(404);
  });

  it('validates types, dropdown options and cell-level rules on the server', async () => {
    const f = await fixture();
    const { cPrice, cMake, rOpen, rForced } = f.ids;
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rOpen.id, cPrice.id, 'abc')])).status).toBe(422);
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rForced.id, cMake.id, 'Schneider')])).status).toBe(422); // not in the dropdown
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rForced.id, cMake.id, 'Siemens')])).status).toBe(200);
    // cell (0, Make) has its own list rule ['ABB'] which overrides the column list
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rOpen.id, cMake.id, 'Siemens')])).status).toBe(422);
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rOpen.id, cMake.id, 'ABB')])).status).toBe(200);
  });

  it('applies a column lock the Admin makes while the vendor already has the sheet open, but keeps explicit cell overrides', async () => {
    const f = await fixture();
    // The vendor opens the sheet (nothing is cached server-side) ...
    expect((await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`)).status).toBe(200);
    const price = f.ids.cPrice.id;
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(f.ids.rOpen.id, price, 10)])).status).toBe(200);
    // ... then the Admin locks the Price column (what a header double-click does) and gives ONE cell its own override.
    const current = (await admin(`/api/admin/sheets/${f.sheetId}/document`)).body.document;
    const columns = current.columns.map((c: any) => (c.id === price ? { ...c, owner: 'MASTER' } : c));
    const overrideCell = { r: 3, c: 1, v: null, p: { vendorEditable: true, required: false } };
    await ok(save(f.sheetId, { baseRevision: current.revision, columns, rows: current.rows, cells: [overrideCell], styles: {}, config: current.config }));
    // Locked column: the vendor is refused immediately (server-side), no reload needed.
    const refused = await put(vendorCookie, f.abbWb, f.sheetId, [edit(f.ids.rOpen.id, price, 11, { expectedVersion: 1 })]);
    expect(refused.status).toBe(403);
    // The explicit cell override still wins over the column.
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(f.ids.rReq.id, price, 12)])).status).toBe(200);
    // Unlocking restores it.
    const again = (await admin(`/api/admin/sheets/${f.sheetId}/document`)).body.document;
    await ok(save(f.sheetId, { baseRevision: again.revision, columns: again.columns.map((c: any) => (c.id === price ? { ...c, owner: 'VENDOR' } : c)), rows: again.rows, cells: [], styles: {}, config: again.config }));
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(f.ids.rOpen.id, price, 13, { expectedVersion: 1 })])).status).toBe(200);
  });

  it('detects concurrent edits with expectedVersion and rejects duplicate cells in one request', async () => {
    const f = await fixture();
    const { cPrice, rOpen } = f.ids;
    await put(vendorCookie, f.abbWb, f.sheetId, [edit(rOpen.id, cPrice.id, 1)]);
    const stale = await put(vendorCookie, f.abbWb, f.sheetId, [edit(rOpen.id, cPrice.id, 2, { expectedVersion: 0 })]);
    expect(stale.status).toBe(409);
    const fresh = await put(vendorCookie, f.abbWb, f.sheetId, [edit(rOpen.id, cPrice.id, 2, { expectedVersion: 1 })]);
    expect(fresh.status).toBe(200);
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rOpen.id, cPrice.id, 3), edit(rOpen.id, cPrice.id, 4)])).status).toBe(422);
    const hist = await db.select().from(s.cellChangeHistory).where(eq(s.cellChangeHistory.vendorWorkbookId, f.abbWb));
    expect(hist.every((h) => h.scope === 'VENDOR')).toBe(true);
    expect(hist).toHaveLength(2);
  });
});

describe('required cells and submission', () => {
  it('blocks submission until required cells are filled, then locks the workbook', async () => {
    const f = await fixture();
    const { cPrice, cMake, rOpen, rForced, rReq, cNote } = f.ids;
    const missing = await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/missing-required`);
    // Price is required (column); cell (3,Price) is explicitly not required; the master value 99 in (0,Price) counts as filled.
    const keys = missing.body.missing.map((m: any) => `${m.row}:${m.column}`);
    expect(keys).toContain('3:2'); // forced-editable row, Price column, empty
    expect(keys).not.toContain('1:2');
    expect(keys).not.toContain('4:2');
    const blocked = await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/submit`, 'POST');
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details.missingCount).toBeGreaterThan(0);

    // a REQUIRED ROW makes every editable cell in it required (Make here); Price is excused by its cell setting
    expect(keys).toContain('4:3');
    await put(vendorCookie, f.abbWb, f.sheetId, [edit(rForced.id, cPrice.id, 5), edit(rReq.id, cMake.id, 'ABB')]);
    const ready = await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/missing-required`);
    expect(ready.body.missingCount).toBe(0);
    const done = await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/submit`, 'POST');
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.status).toBe('SUBMITTED');
    // no more edits after submission, and no second submission
    expect((await put(vendorCookie, f.abbWb, f.sheetId, [edit(rOpen.id, cNote.id, 'late')])).status).toBe(409);
    expect((await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/submit`, 'POST')).status).toBe(409);
    const doc = (await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`)).body.document;
    expect(doc.canEdit).toBe(false);
  });

  it('does not let an Admin submit on a vendor’s behalf', async () => {
    const f = await fixture();
    expect((await as(adminCookie, `/api/vendor/workbooks/${f.abbWb}/submit`, 'POST')).status).toBe(403);
  });
});

describe('workbook naming', () => {
  it('builds BHQ_PLC_<VENDOR>.xlsx from the shared package code and each vendor code', async () => {
    const { buildVendorWorkbookCode, buildVendorWorkbookName } = await import('../shared/naming.js');
    expect(['ABB', 'Siemens', 'SCHNEIDER'].map((v) => buildVendorWorkbookName('BHQ_PLC', v))).toEqual([
      'BHQ_PLC_ABB.xlsx',
      'BHQ_PLC_SIEMENS.xlsx',
      'BHQ_PLC_SCHNEIDER.xlsx',
    ]);
    expect(buildVendorWorkbookCode(' bhq plc ', 'a-b-b')).toBe('BHQ_PLC_A_B_B');
    expect(() => buildVendorWorkbookCode('', 'ABB')).toThrow();
  });
});

describe('unchanged documents are not sent again (ETag / 304)', () => {
  it('answers 304 while nothing changed, and a full document again after any change', async () => {
    const f = await fixture();
    const url = `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`;
    const first = await as(vendorCookie, url);
    expect(first.status).toBe(200);
    expect(first.etag).toBeTruthy();
    const same = await as(vendorCookie, url, 'GET', undefined, { 'if-none-match': first.etag! });
    expect(same.status).toBe(304);
    // a vendor answer changes the document
    await put(vendorCookie, f.abbWb, f.sheetId, [edit(f.ids.rOpen.id, f.ids.cPrice.id, 5)]);
    const afterAnswer = await as(vendorCookie, url, 'GET', undefined, { 'if-none-match': first.etag! });
    expect(afterAnswer.status).toBe(200);
    expect(afterAnswer.etag).not.toBe(first.etag);
    expect((await as(vendorCookie, url, 'GET', undefined, { 'if-none-match': afterAnswer.etag! })).status).toBe(304);
    // an Admin edit of the master sheet changes it too
    const m = await admin(`/api/admin/sheets/${f.sheetId}/document`);
    const masterTag = m.body && (await call(`/api/admin/sheets/${f.sheetId}/document`, { cookie: adminCookie })).headers.get('etag');
    expect(masterTag).toBeTruthy();
    const doc = m.body.document;
    await ok(save(f.sheetId, { ...doc, baseRevision: doc.revision, cells: doc.cells.map((c: any) => (c.r === 2 && c.c === 0 ? { ...c, v: 'Switch 2' } : c)) }));
    expect((await as(vendorCookie, url, 'GET', undefined, { 'if-none-match': afterAnswer.etag! })).status).toBe(200);
    const adminAgain = await call(`/api/admin/sheets/${f.sheetId}/document`, { cookie: adminCookie, headers: { 'if-none-match': masterTag! } });
    expect(adminAgain.status).toBe(200);
  });

  it('an edit on one worksheet does not make the other worksheets of the workbook download again', async () => {
    const f = await fixture();
    const second = await ok(admin(`/api/admin/master-workbooks/${f.masterWorkbookId}/sheets`, 'POST', { name: 'Second' }), 201);
    const other = second?.sheetId as string | undefined;
    expect(other, JSON.stringify(second)).toBeTruthy();
    const before = await call(`/api/admin/sheets/${other}/document`, { cookie: adminCookie });
    const tag = before.headers.get('etag')!;
    const m = (await admin(`/api/admin/sheets/${f.sheetId}/document`)).body.document;
    await ok(save(f.sheetId, { ...m, baseRevision: m.revision, cells: m.cells.map((c: any) => (c.r === 2 && c.c === 0 ? { ...c, v: 'Other edit' } : c)) }));
    const again = await call(`/api/admin/sheets/${other}/document`, { cookie: adminCookie, headers: { 'if-none-match': tag } });
    expect(again.status).toBe(304);
  });

  it('a change on the Config page (it sets the dates in the headings) makes vendor worksheets download again', async () => {
    const f = await fixture();
    const url = `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`;
    const first = await as(vendorCookie, url);
    await db.insert(s.appSettings).values({ key: 'app', value: { test: 1 } }).onConflictDoUpdate({ target: s.appSettings.key, set: { value: { test: 2 }, updatedAt: new Date() } });
    expect((await as(vendorCookie, url, 'GET', undefined, { 'if-none-match': first.etag! })).status).toBe(200);
    await db.delete(s.appSettings).where(eq(s.appSettings.key, 'app'));
  });

  it('also works through the app’s own X-Doc-Etag header (the platform may swallow If-None-Match)', async () => {
    const f = await fixture();
    const url = `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`;
    const first = await as(vendorCookie, url);
    expect((await as(vendorCookie, url, 'GET', undefined, { 'x-doc-etag': first.etag! })).status).toBe(304);
    expect((await as(vendorCookie, url, 'GET', undefined, { 'x-doc-etag': first.etag!, 'if-none-match': '"other"' })).status).toBe(200);
    expect((await as(vendorCookie, url, 'GET', undefined, { 'x-doc-etag': '"old"' })).status).toBe(200);
  });

  it('never gives a 304 to another vendor or to someone without access', async () => {
    const f = await fixture();
    const url = `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`;
    const mine = await as(vendorCookie, url);
    const other = await as(siemensCookie, url, 'GET', undefined, { 'if-none-match': mine.etag! });
    expect(other.status).toBe(404);
    const anon = await as('', url, 'GET', undefined, { 'if-none-match': mine.etag! });
    expect(anon.status).toBe(401);
  });

  it('counts an unchanged open as 0 bytes in the network report', async () => {
    const f = await fixture();
    const url = `/api/vendor/workbooks/${f.abbWb}/sheets/${f.sheetId}/document`;
    const first = await as(vendorCookie, url);
    await as(vendorCookie, url, 'GET', undefined, { 'if-none-match': first.etag! });
    const rows = await db.select().from(s.workbookTransfers).where(eq(s.workbookTransfers.sheetId, f.sheetId));
    expect(rows.map((r) => r.bytes).sort((a, b) => a - b)[0]).toBe(0);
    expect(rows).toHaveLength(2);
  });
});

describe('Admin opening a vendor workbook', () => {
  it('gets 304 on the second open of both document routes', async () => {
    const f = await fixture();
    for (const kind of ['document', 'vendor-view']) {
      const url = `/api/admin/vendor-workbooks/${f.abbWb}/sheets/${f.sheetId}/${kind}`;
      const first = await call(url, { cookie: adminCookie });
      expect(first.status).toBe(200);
      const tag = first.headers.get('etag');
      expect(tag, kind).toBeTruthy();
      const again = await call(url, { cookie: adminCookie, headers: { 'if-none-match': tag! } });
      expect(again.status, kind).toBe(304);
    }
  });
});

describe('extra worksheets (one vendor only)', () => {
  const extraDoc = () => {
    const a = col({ header: 'Item', owner: 'VENDOR' });
    const b = col({ header: 'Qty', owner: 'VENDOR' });
    const r1 = row();
    return {
      a,
      b,
      r1,
      doc: {
        baseRevision: 0,
        columns: [a, b],
        rows: [r1],
        cells: [
          { r: 0, c: 0, v: 'Spare cable', s: 's1' },
          { r: 0, c: 1, v: 6, f: '=2*3' },
        ],
        styles: { s1: { bl: 1 } },
        config,
      },
    };
  };

  it('adds the sheet at the end of that vendor’s workbook only, numbers a clashing name, keeps it out of the master, and lets both sides write in it', async () => {
    const f = await fixture();
    // The master workbook's first worksheet is called "Sheet1" or similar: ask for a name that is already taken.
    const mastered = await ok(admin(`/api/admin/master-workbooks/${f.masterWorkbookId}`));
    const takenName = mastered.sheets[0].name as string;
    const made = await ok(admin(`/api/admin/vendor-workbooks/${f.abbWb}/extra-sheets`, 'POST', { name: takenName }), 201);
    expect(made.name).toBe(`${takenName} (2)`);
    const x = extraDoc();
    await ok(save(made.sheetId, x.doc));

    // Master side: not listed, not counted.
    const after = await ok(admin(`/api/admin/master-workbooks/${f.masterWorkbookId}`));
    expect(after.sheets.map((s: any) => s.id)).not.toContain(made.sheetId);
    const list = await ok(admin('/api/admin/master-workbooks'));
    const summary = (list.workbooks as any[]).find((w) => w.id === f.masterWorkbookId);
    if (summary && 'sheetCount' in summary) expect(summary.sheetCount).toBe(1);

    // Vendor ABB sees it as the LAST sheet; Siemens does not.
    const abbList = (await as(vendorCookie, '/api/vendor/workbooks')).body.workbooks.find((w: any) => w.id === f.abbWb);
    expect(abbList.sheets.map((s: any) => s.name)).toEqual([takenName, `${takenName} (2)`]);
    const sieList = (await as(siemensCookie, '/api/vendor/workbooks')).body.workbooks.find((w: any) => w.id === f.siemensWb);
    expect(sieList.sheets).toHaveLength(1);
    expect((await as(siemensCookie, `/api/vendor/workbooks/${f.siemensWb}/sheets/${made.sheetId}/document`)).status).toBe(404);

    // The vendor sees the values AND the formula, and may write in every cell (nothing is locked).
    const doc = (await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/sheets/${made.sheetId}/document`)).body.document;
    expect(doc.name).toBe(`${takenName} (2)`);
    expect(doc.extra).toBe(true);
    // The Admin's own document route flags it too (the Index list reads it).
    expect((await admin(`/api/admin/vendor-workbooks/${f.abbWb}/sheets/${made.sheetId}/document`)).body.document.extra).toBe(true);
    expect(doc.cells.find((c: any) => c.r === 0 && c.c === 1)).toMatchObject({ v: 6, f: '=2*3' });
    expect(doc.columns.map((c: any) => c.owner)).toEqual(['VENDOR', 'VENDOR']);
    const w = await put(vendorCookie, f.abbWb, made.sheetId, [edit(x.r1.id, x.a.id, 'Spare cable v2')]);
    expect(w.status, JSON.stringify(w.body)).toBe(200);
    const again = (await as(vendorCookie, `/api/vendor/workbooks/${f.abbWb}/sheets/${made.sheetId}/document`)).body.document;
    expect(again.cells.find((c: any) => c.r === 0 && c.c === 0).v).toBe('Spare cable v2');

    // No Admin / vendor comment columns were added, and the master's change history is untouched.
    expect(doc.columns.some((c: any) => c.adminReview || c.vendorComment)).toBe(false);
    const hist = await db.select().from(s.cellChangeHistory).where(eq(s.cellChangeHistory.sheetId, made.sheetId));
    expect(hist.filter((h) => h.scope === 'MASTER')).toHaveLength(0);
    expect(hist.filter((h) => h.scope !== 'MASTER').length).toBeGreaterThan(0); // the vendor's own edit is still recorded
  });

  it('is not given to a vendor that is allotted the package later, and adding Admin columns skips it', async () => {
    const f = await fixture();
    const made = await ok(admin(`/api/admin/vendor-workbooks/${f.abbWb}/extra-sheets`, 'POST', { name: 'Offer notes' }), 201);
    await ok(save(made.sheetId, extraDoc().doc));
    const sheets = await db.select().from(s.masterSheets).where(eq(s.masterSheets.id, made.sheetId));
    expect(sheets[0]!.extraForVendorWorkbookId).toBe(f.abbWb);
    const cols = await db.select().from(s.masterColumns).where(eq(s.masterColumns.sheetId, made.sheetId));
    expect(cols).toHaveLength(2);
    expect(cols.every((c) => c.owner === 'VENDOR')).toBe(true);
  });

  it('only an Admin may add one', async () => {
    const f = await fixture();
    expect((await as(vendorCookie, `/api/admin/vendor-workbooks/${f.abbWb}/extra-sheets`, 'POST', { name: 'x' })).status).toBe(403);
    expect((await call(`/api/admin/vendor-workbooks/${f.abbWb}/extra-sheets`, { method: 'POST', body: { name: 'x' } })).status).toBe(401);
  });
});

describe('worksheets dropped on a package (every vendor of it)', () => {
  const drop = (name: string) => {
    const a = col({ header: '' });
    const b = col({ header: '' });
    const r1 = row();
    const r2 = row();
    return { name, a, b, r1, r2, doc: { baseRevision: 0, columns: [a, b], rows: [r1, r2], cells: [{ r: 0, c: 0, v: 'Item' }, { r: 0, c: 1, v: 'Qty' }, { r: 1, c: 0, v: 'Spare' }, { r: 1, c: 1, v: 6, f: '=2*3' }], styles: {}, config } };
  };
  const addAll = async (masterId: string, ...xs: ReturnType<typeof drop>[]) => {
    const made = [];
    for (const x of xs) {
      const m = await ok(admin(`/api/admin/master-workbooks/${masterId}/shared-sheets`, 'POST', { name: x.name }), 201);
      await ok(admin(`/api/admin/sheets/${m.sheetId}/document?import=1`, 'PUT', x.doc));
      made.push(m as { sheetId: string; name: string });
    }
    return { made, result: await ok(admin(`/api/admin/master-workbooks/${masterId}/shared-sheets`, 'PUT', { sheetIds: made.map((m) => m.sheetId) })) };
  };
  const pickKeys = (from: any, like: object) => Object.fromEntries(Object.keys(like).map((k) => [k, from[k]]));
  const sheetsOf = async (cookie: string, id: string) => (await as(cookie, '/api/vendor/workbooks')).body.workbooks.find((w: any) => w.id === id).sheets.map((x: any) => x.name) as string[];
  const docOf = async (cookie: string, wb: string, sheet: string) => (await as(cookie, `/api/vendor/workbooks/${wb}/sheets/${sheet}/document`)).body.document;

  it('reaches every vendor at the end of the workbook, numbers a taken name, locks the content and opens one comment column', async () => {
    const f = await fixture();
    const first = (await ok(admin(`/api/admin/master-workbooks/${f.masterWorkbookId}`))).sheets[0].name as string;
    const x = drop(first);
    const y = drop('Spares');
    const half = await ok(admin(`/api/admin/master-workbooks/${f.masterWorkbookId}/shared-sheets`, 'POST', { name: 'Half' }), 201);
    expect(await sheetsOf(vendorCookie, f.abbWb)).toEqual([first]); // not delivered yet: no vendor sees it
    await ok(admin(`/api/admin/sheets/${half.sheetId}`, 'PATCH', { archived: true }));

    const { made, result } = await addAll(f.masterWorkbookId, x, y);
    expect(made.map((m) => m.name)).toEqual([`${first} (2)`, 'Spares']);
    expect(result.vendors).toHaveLength(2);
    expect(result).toMatchObject({ reopened: [], notReopened: [], frozen: [] });
    expect(await sheetsOf(vendorCookie, f.abbWb)).toEqual([first, `${first} (2)`, 'Spares']);
    expect(await sheetsOf(siemensCookie, f.siemensWb)).toEqual([first, `${first} (2)`, 'Spares']);
    expect((await ok(admin(`/api/admin/master-workbooks/${f.masterWorkbookId}`))).sheets.filter((s: any) => !s.archived).map((s: any) => s.name)).toEqual([first, `${first} (2)`, 'Spares']);

    const id = made[1]!.sheetId;
    const doc = await docOf(vendorCookie, f.abbWb, id);
    expect(doc.extra).toBeUndefined();
    const own = doc.columns.filter((c: any) => c.vendorComment);
    expect(own).toHaveLength(1); // its own comment column only, not the one of the other vendor
    expect(doc.changed ?? []).toEqual([]); // a new worksheet is not marked cell by cell as changed
    expect((await put(vendorCookie, f.abbWb, id, [edit(y.r2.id, y.b.id, 7)])).status).not.toBe(200);
    expect((await put(vendorCookie, f.abbWb, id, [edit(y.r2.id, own[0].id, 'We offer 8')])).status).toBe(200);
    const other = await docOf(siemensCookie, f.siemensWb, id);
    expect(JSON.stringify(other)).not.toContain('We offer 8');

    // Editing it in the master changes it for everyone, and that IS marked as a change.
    const master = (await ok(admin(`/api/admin/sheets/${id}/document`))).document;
    const cells = master.cells.map((c: any) => (c.v === 'Spare' ? { ...c, v: 'Spare part' } : c));
    await ok(save(id, { baseRevision: master.revision, columns: master.columns.map((c: any) => pickKeys(c, col())), rows: master.rows.map((r: any) => pickKeys(r, row())), cells, styles: master.styles, config: master.config }));
    const after = await docOf(siemensCookie, f.siemensWb, id);
    expect(after.cells.some((c: any) => c.v === 'Spare part')).toBe(true);
    expect(after.changed).toHaveLength(1);
  });

  it('copies the added columns of the other worksheets in the same order, so undo and delete hit the same column everywhere', async () => {
    const f = await fixture();
    for (const kind of ['vendor', 'admin', 'vendor'] as const) await ok(admin(`/api/admin/master-workbooks/${f.masterWorkbookId}/review-column`, 'POST', { kind, header: `${kind} note` }));
    const { made } = await addAll(f.masterWorkbookId, drop('New'));
    const added = async (sheetId: string) => (await ok(admin(`/api/admin/sheets/${sheetId}/document`))).document.columns.filter((c: any) => c.vendorComment || c.adminReview).map((c: any) => (c.vendorComment ? 'vendor' : 'admin'));
    expect(await added(made[0]!.sheetId)).toEqual(['vendor', 'admin', 'vendor']);
    await ok(admin(`/api/admin/master-workbooks/${f.masterWorkbookId}/review-column`, 'POST', { remove: 1 })); // the Admin column
    expect(await added(made[0]!.sheetId)).toEqual(['vendor', 'vendor']);
    expect(await added(f.sheetId)).toEqual(['vendor', 'vendor']);
  });

  it('reopens submitted and approved workbooks with the reason, leaves the others, and names frozen ones', async () => {
    const f = await fixture();
    const user = await db.select().from(s.users).where(eq(s.users.email, 'user@abb.example.test'));
    await db.insert(s.submissions).values({ vendorWorkbookId: f.abbWb, roundNumber: 1, syncedVersion: 1, status: 'ACCEPTED', submittedBy: user[0]!.id } as never);
    await db.update(s.vendorWorkbooks).set({ status: 'ACCEPTED' }).where(eq(s.vendorWorkbooks.id, f.abbWb));
    const [sie] = await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.id, f.siemensWb));
    await ok(admin(`/api/admin/assignments/${sie!.assignmentId}/freeze`, 'PUT', { frozen: true }));
    const { made, result } = await addAll(f.masterWorkbookId, drop('Late'));
    expect(result.reopened).toHaveLength(1);
    expect(result.frozen).toHaveLength(1);
    const status = async (id: string) => (await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.id, id)))[0]!.status;
    expect(await status(f.abbWb)).toBe('REOPENED');
    expect(await status(f.siemensWb)).toBe('NOT_STARTED');
    const [round] = await db.select().from(s.submissions).where(eq(s.submissions.vendorWorkbookId, f.abbWb));
    expect(round!.reopenReason).toBe('New worksheet added: Late');
    expect((await docOf(vendorCookie, f.abbWb, made[0]!.sheetId)).canEdit).toBe(true);
  });

  it('copies the comments of the rows in both to a separate worksheet: each vendor its own, in its own column, with writer and time', async () => {
    const f = await fixture();
    const a = await addAll(f.masterWorkbookId, drop('BOQ'));
    const old = a.made[0]!.sheetId;
    const master = `/api/admin/master-workbooks/${f.masterWorkbookId}`;
    await ok(admin(`${master}/review-column`, 'POST', { kind: 'admin' }));
    const oldDoc = (await ok(admin(`/api/admin/sheets/${old}/document`))).document;
    const own = (doc: any, flag: string) => doc.columns.find((c: any) => c[flag]).id as string;
    const abbDoc = await docOf(vendorCookie, f.abbWb, old);
    const sieDoc = await docOf(siemensCookie, f.siemensWb, old);
    const [r1, r2] = oldDoc.rows.map((r: any) => r.id);
    expect((await put(vendorCookie, f.abbWb, old, [edit(r1, own(abbDoc, 'vendorComment'), 'ABB kept'), edit(r2, own(abbDoc, 'vendorComment'), 'ABB row deleted')])).status).toBe(200);
    expect((await put(siemensCookie, f.siemensWb, old, [edit(r1, own(sieDoc, 'vendorComment'), 'Siemens kept')])).status).toBe(200);
    // The Admin writes a comment, and changes one cell of an own column for ABB only (that change is not a comment: it stays behind).
    const byAdmin = (cells: any[]) => admin(`/api/admin/vendor-workbooks/${f.abbWb}/sheets/${old}/responses`, 'PUT', { edits: cells });
    await ok(byAdmin([edit(r1, own(oldDoc, 'adminReview'), 'JSW kept'), edit(r1, oldDoc.columns[1].id, 'only for ABB')]));
    const before = await db.select().from(s.vendorResponses).where(eq(s.vendorResponses.masterSheetId, old));

    const x = drop('BOQ');
    const made = await ok(admin(`${master}/shared-sheets`, 'POST', { name: 'BOQ' }), 201);
    expect(made.name).toBe('BOQ (2)');
    await ok(admin(`/api/admin/sheets/${made.sheetId}/document?import=1`, 'PUT', x.doc));
    const copies = [{ fromSheetId: old, toSheetId: made.sheetId, rows: [[r1, x.r2.id]], columns: [[oldDoc.columns[0].id, x.a.id], [oldDoc.columns[1].id, x.b.id]] }];
    const result = await ok(admin(`${master}/shared-sheets`, 'PUT', { sheetIds: [made.sheetId], copies }));
    expect(result.copies).toEqual([{ sheetId: made.sheetId, copied: 3, notCopied: 0 }]);

    const rows = await db.select().from(s.vendorResponses).where(eq(s.vendorResponses.masterSheetId, made.sheetId));
    expect(rows.map((r) => r.value).sort()).toEqual(['ABB kept', 'JSW kept', 'Siemens kept']);
    expect(rows.every((r) => r.masterRowId === x.r2.id)).toBe(true);
    for (const r of rows) {
      const from = before.find((b) => b.value === r.value)!;
      expect([r.updatedAt.getTime(), r.updatedBy]).toEqual([from.updatedAt.getTime(), from.updatedBy]);
    }
    const abbNew = await docOf(vendorCookie, f.abbWb, made.sheetId);
    const text = JSON.stringify(abbNew.cells);
    expect(text).toContain('ABB kept');
    expect(text).toContain('JSW kept');
    expect(text).not.toMatch(/Siemens kept|ABB row deleted|only for ABB/);
    expect(JSON.stringify((await docOf(siemensCookie, f.siemensWb, made.sheetId)).cells)).not.toMatch(/ABB|JSW kept/);
    // The old worksheet keeps everything.
    expect(await db.select().from(s.vendorResponses).where(eq(s.vendorResponses.masterSheetId, old))).toEqual(before);

    // Only between worksheets of this package, and only into a new one.
    const other = await fixture();
    expect((await admin(`${master}/shared-sheets`, 'PUT', { sheetIds: [made.sheetId], copies: [{ ...copies[0], fromSheetId: other.sheetId }] })).status).toBe(422);
    expect((await admin(`${master}/shared-sheets`, 'PUT', { sheetIds: [made.sheetId], copies: [{ ...copies[0], toSheetId: old }] })).status).toBe(422);
    expect((await admin(`${master}/shared-sheets`, 'PUT', { sheetIds: [] })).status).toBe(422);
  });

  it('replaces the content of an existing worksheet: comments stay, the changed cell is marked, a submitted workbook is reopened', async () => {
    const f = await fixture();
    const { made } = await addAll(f.masterWorkbookId, drop('GTP'));
    const id = made[0]!.sheetId;
    const mine = (await docOf(vendorCookie, f.abbWb, id)).columns.find((c: any) => c.vendorComment).id;
    const doc = (await ok(admin(`/api/admin/sheets/${id}/document`))).document;
    expect((await put(vendorCookie, f.abbWb, id, [edit(doc.rows[1].id, mine, 'We offer 8')])).status).toBe(200);
    const user = await db.select().from(s.users).where(eq(s.users.email, 'user@abb.example.test'));
    await db.insert(s.submissions).values({ vendorWorkbookId: f.abbWb, roundNumber: 1, syncedVersion: 1, status: 'SUBMITTED', submittedBy: user[0]!.id } as never);
    await db.update(s.vendorWorkbooks).set({ status: 'SUBMITTED' }).where(eq(s.vendorWorkbooks.id, f.abbWb));

    // What the browser sends: the stored columns and rows, and only the cells that differ.
    const body = { baseRevision: doc.revision, columns: doc.columns, rows: doc.rows, cells: [{ r: 1, c: 0, v: 'Spare part' }], styles: {}, config: doc.config };
    await ok(save(id, body));
    expect((await save(id, body)).status).toBe(409); // compared with an older state: refused
    const result = await ok(admin(`/api/admin/master-workbooks/${f.masterWorkbookId}/shared-sheets`, 'PUT', { sheetIds: [], replacedIds: [id] }));
    expect(result).toMatchObject({ vendors: expect.arrayContaining([expect.any(String)]), copies: [] });
    expect(result.reopened).toHaveLength(1);
    const [round] = await db.select().from(s.submissions).where(eq(s.submissions.vendorWorkbookId, f.abbWb));
    expect(round!.reopenReason).toBe('Worksheet replaced: GTP');
    const after = await docOf(vendorCookie, f.abbWb, id);
    expect(JSON.stringify(after.cells)).toContain('We offer 8');
    expect(JSON.stringify(after.cells)).toContain('Spare part');
    expect(after.columns.map((c: any) => c.id)).toEqual(expect.arrayContaining([mine]));
    expect(after.changed).toEqual([{ r: 1, c: 0 }]);
    expect(await sheetsOf(vendorCookie, f.abbWb)).toHaveLength(2);
  });

  it('is an ordinary master worksheet for a vendor allotted later; only an Admin may add one, and only to its own master', async () => {
    const b = await ok(admin('/api/admin/master-workbooks', 'POST', { name: `Later ${randomUUID().slice(0, 6)}`, categoryId }), 201);
    const { made, result } = await addAll(b.workbook.id, drop('Early bird'));
    expect(result.vendors).toEqual([]);
    await ok(admin(`/api/admin/master-workbooks/${b.workbook.id}/assignments`, 'POST', { vendorIds: [abbId] }));
    const [wb] = await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.masterWorkbookId, b.workbook.id));
    const got = await db.select().from(s.vendorSheets).where(eq(s.vendorSheets.vendorWorkbookId, wb!.id));
    expect(got.map((g) => g.masterSheetId)).toContain(made[0]!.sheetId);
    const url = `/api/admin/master-workbooks/${b.workbook.id}/shared-sheets`;
    // Adding files is for the Admin only: the server refuses a vendor and anyone who is not signed in, whatever the screen shows.
    for (const [path, method, body] of [
      [url, 'POST', { name: 'x' }],
      [url, 'PUT', { sheetIds: [made[0]!.sheetId] }],
      [`/api/admin/vendor-workbooks/${wb!.id}/extra-sheets`, 'POST', { name: 'x' }],
      [`/api/admin/vendor-workbooks/${wb!.id}/returned-excel`, 'POST', {}],
      ['/api/admin/master-workbooks', 'POST', { name: 'x', categoryId }],
    ] as const) {
      expect((await as(vendorCookie, path, method, body)).status, path).toBe(403);
      expect((await call(path, { method, body })).status, path).toBe(401);
    }
    const f = await fixture();
    expect((await admin(url, 'PUT', { sheetIds: [f.sheetId] })).status).toBe(422);
  });
});
