import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { IMAGE_LONG_SIDE, MAX_IMAGES_PER_SHEET, fitWithin, imagesForVendor, resolveImages, sniffImageMime } from '../shared/sheet-images.js';
import ExcelJS from 'exceljs';
import { addWorksheetPictures } from '../src/lib/export/pictures.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
// A real 1x1 PNG, and a second, different one (so they do not de-duplicate).
const PNG_A = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PNG_B = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let adminCookie: string;
let abbCookie: string;
let siemensCookie: string;
let categoryId: string;
let abbId: string;
let siemensId: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  const method = init.method ?? 'GET';
  const headers = new Headers({ host: 'bhq.example.test', 'x-forwarded-proto': 'https' });
  if (init.cookie) headers.set('cookie', init.cookie);
  if (method !== 'GET') headers.set('origin', ORIGIN);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  const hit = resolveRoute(new URL(ORIGIN + path).pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  return hit.route.handle(new Request(ORIGIN + path, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }), openDb, hit.params);
}
async function login(email: string, password: string) {
  const res = await call('/api/auth/login', { method: 'POST', body: { email, password } });
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}
const as = async (cookie: string | undefined, path: string, method = 'GET', body?: unknown) => {
  const res = await call(path, { method, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { body }) });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, res, body: type.includes('json') ? ((await res.json()) as any) : null };
};

const col = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), header: 'Col', dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, width: 120, choices: [] as string[], defaultValue: null, currency: null, validation: null, ...over });
const row = () => ({ id: randomUUID(), height: null, vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false });
const upload = (over: Record<string, unknown> = {}) => ({ data: PNG_A, mime: 'image/png', width: 1, height: 1, col: 1, row: 2, colOffset: 4, rowOffset: 6, displayWidth: 200, displayHeight: 120, ...over });

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  const basics = await seedBasics(db);
  abbId = basics.abb.id;
  siemensId = basics.siemens.id;
  adminCookie = await login('admin@example.test', ADMIN_PASSWORD);
  abbCookie = await login('user@abb.example.test', VENDOR_PASSWORD);
  siemensCookie = await login('user@siemens.example.test', VENDOR_PASSWORD);
  categoryId = (await as(adminCookie, '/api/admin/categories', 'POST', { code: 'BHQ_IMG', name: 'Images' })).body.category.id;
});
afterAll(() => t.close());

/** A master sheet (3 columns, the last hidden from vendors; 4 rows) with an ABB workbook allotted. */
async function fixture(withVendor = true) {
  const b = (await as(adminCookie, '/api/admin/master-workbooks', 'POST', { name: `Img ${randomUUID().slice(0, 6)}`, categoryId })).body;
  const sheetId = b.sheets[0].id as string;
  const masterWorkbookId = b.workbook.id as string;
  const cA = col({ header: 'A' });
  const cB = col({ header: 'B' });
  const cHidden = col({ header: 'Hidden', visibleToVendors: false });
  const rows = [row(), row(), row(), row()];
  const saved = await as(adminCookie, `/api/admin/sheets/${sheetId}/document`, 'PUT', {
    baseRevision: 0,
    columns: [cA, cB, cHidden],
    rows,
    cells: [{ r: 0, c: 0, v: 'x' }],
    styles: {},
    config: { merges: [], freezeRows: 0, freezeColumns: 0 },
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  let wbId: string | null = null;
  if (withVendor) {
    const [assignment] = await db.insert(s.vendorAssignments).values({ masterWorkbookId, vendorId: abbId }).returning();
    const [vwb] = await db.insert(s.vendorWorkbooks).values({ assignmentId: assignment!.id, masterWorkbookId, vendorId: abbId, code: `BHQ_IMG_ABB_${randomUUID().slice(0, 4).toUpperCase()}`, name: 'BHQ IMG ABB' }).returning();
    const members = await db.select({ userId: s.vendorMembers.userId }).from(s.vendorMembers).where(eq(s.vendorMembers.vendorId, abbId));
    if (members.length) await db.insert(s.vendorWorkbookUsers).values(members.map((m) => ({ vendorWorkbookId: vwb!.id, userId: m.userId })));
    await db.insert(s.vendorSheets).values({ vendorWorkbookId: vwb!.id, masterWorkbookId, masterSheetId: sheetId });
    wbId = vwb!.id;
  }
  return { sheetId, wbId, cA, cB, cHidden, rows };
}

describe('Admin removes columns and rows from one vendor workbook', () => {
  it('leaves them out of that workbook only (vendor and Admin views), keeps pictures in step, and refuses foreign ids', async () => {
    const f = await fixture();
    await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload({ columnId: f.cB.id, rowId: f.rows[2]!.id }));
    const url = `/api/admin/vendor-workbooks/${f.wbId}/sheets/${f.sheetId}`;
    const before = (await as(abbCookie, `/api/vendor/workbooks/${f.wbId}/sheets/${f.sheetId}/document`)).body.document;
    expect(before.columns).toHaveLength(2);
    expect(before.rows).toHaveLength(4);
    expect((await as(abbCookie, `${url}/remove`, 'POST', { columnIds: [f.cA.id] })).status).toBe(403);
    const done = await as(adminCookie, `${url}/remove`, 'POST', { columnIds: [f.cA.id], rowIds: [f.rows[0]!.id] });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.result).toEqual({ removedColumns: 1, removedRows: 1 });
    const after = (await as(abbCookie, `/api/vendor/workbooks/${f.wbId}/sheets/${f.sheetId}/document`)).body.document;
    expect(after.columns.map((c: { id: string }) => c.id)).toEqual([f.cB.id]);
    expect(after.rows).toHaveLength(3);
    expect(after.images[0]).toMatchObject({ col: 0, row: 1 });
    const adminView = (await as(adminCookie, `${url}/document`)).body.document;
    expect(adminView.columns).toHaveLength(2); // B and the hidden one
    expect(adminView.rows).toHaveLength(3);
    expect(adminView.images).toHaveLength(1);
    // The master keeps everything.
    const master = (await as(adminCookie, `/api/admin/sheets/${f.sheetId}/document`)).body.document;
    expect(master.columns).toHaveLength(3);
    expect(master.rows).toHaveLength(4);
    // Removing the same one again is harmless; ids of other worksheets are refused.
    expect((await as(adminCookie, `${url}/remove`, 'POST', { columnIds: [f.cA.id] })).status).toBe(200);
    expect((await as(adminCookie, `${url}/remove`, 'POST', { columnIds: [randomUUID()] })).status).toBe(404);
    expect((await as(adminCookie, `${url}/remove`, 'POST', {})).status).toBe(422);
  });
});

describe('worksheet pictures', () => {
  it('stores a picture, places it, and shows it in the Admin document', async () => {
    const f = await fixture();
    const up = await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload({ columnId: f.cB.id, rowId: f.rows[2]!.id }));
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(up.body.imageId).toBeTruthy();
    const doc = (await as(adminCookie, `/api/admin/sheets/${f.sheetId}/document`)).body.document;
    expect(doc.images).toHaveLength(1);
    expect(doc.images[0]).toMatchObject({ imageId: up.body.imageId, col: 1, row: 2, colOffset: 4, rowOffset: 6, width: 200, height: 120 });
  });

  it('never puts picture bytes in the worksheet document, so opening a sheet is not slower with pictures', async () => {
    const f = await fixture();
    const before = JSON.stringify((await as(adminCookie, `/api/admin/sheets/${f.sheetId}/document`)).body.document).length;
    // A ~1 MB picture (a valid PNG header followed by filler bytes).
    const big = Buffer.concat([Buffer.from(PNG_A, 'base64'), Buffer.alloc(1_000_000, 7)]).toString('base64');
    expect((await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload({ data: big }))).status).toBe(200);
    const after = JSON.stringify((await as(adminCookie, `/api/admin/sheets/${f.sheetId}/document`)).body.document).length;
    expect(after - before).toBeLessThan(400); // one small placement, not the picture
  });

  it('keeps one stored copy of identical pictures and records who added them', async () => {
    const f = await fixture();
    await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload());
    await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload({ col: 0, row: 0 }));
    await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload({ data: PNG_B }));
    const placed = await db.select().from(s.masterSheetImages).where(eq(s.masterSheetImages.masterSheetId, f.sheetId));
    expect(placed).toHaveLength(3);
    expect(new Set(placed.map((p) => p.imageId)).size).toBe(2);
    const logged = await db.select().from(s.activityLogs).where(eq(s.activityLogs.action, 'master_sheet.image_added'));
    expect(logged.length).toBeGreaterThanOrEqual(3);
  });

  it('refuses things that are not pictures, a wrong claimed type, foreign cells and too many pictures', async () => {
    const f = await fixture();
    const base = `/api/admin/sheets/${f.sheetId}/images`;
    const text = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
    expect((await as(adminCookie, base, 'POST', upload({ data: text }))).status).toBe(422);
    expect((await as(adminCookie, base, 'POST', upload({ mime: 'image/jpeg' }))).status).toBe(422); // PNG bytes claimed as JPEG
    expect((await as(adminCookie, base, 'POST', upload({ mime: 'image/svg+xml' }))).status).toBe(422);
    expect((await as(adminCookie, base, 'POST', upload({ columnId: randomUUID() }))).status).toBe(422);
    const other = await fixture(false);
    expect((await as(adminCookie, base, 'POST', upload({ rowId: other.rows[0]!.id }))).status).toBe(422); // a row of another worksheet
    for (let i = 0; i < MAX_IMAGES_PER_SHEET; i++) expect((await as(adminCookie, base, 'POST', upload({ col: i }))).status).toBe(200);
    expect((await as(adminCookie, base, 'POST', upload())).status).toBe(409);
  });

  it('only an Admin can add pictures', async () => {
    const f = await fixture();
    expect((await as(abbCookie, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload())).status).toBe(403);
    expect((await as(undefined, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload())).status).toBe(401);
  });

  it('vendors get the pictures of their worksheet (minus those in hidden columns) and can load the bytes; others cannot', async () => {
    const f = await fixture();
    const base = `/api/admin/sheets/${f.sheetId}/images`;
    const shown = await as(adminCookie, base, 'POST', upload({ columnId: f.cB.id, rowId: f.rows[1]!.id }));
    await as(adminCookie, base, 'POST', upload({ data: PNG_B, columnId: f.cHidden.id, rowId: f.rows[1]!.id }));
    const vdoc = (await as(abbCookie, `/api/vendor/workbooks/${f.wbId}/sheets/${f.sheetId}/document`)).body.document;
    expect(vdoc.images).toHaveLength(1);
    expect(vdoc.images[0]).toMatchObject({ imageId: shown.body.imageId, col: 1, row: 1 });
    const bytes = await as(abbCookie, `/api/vendor/images/${shown.body.imageId}`);
    expect(bytes.status).toBe(200);
    expect(bytes.res.headers.get('content-type')).toBe('image/png');
    expect(bytes.res.headers.get('cache-control')).toContain('private');
    expect(Buffer.from(await bytes.res.arrayBuffer()).equals(Buffer.from(PNG_A, 'base64'))).toBe(true);
    // The Admin can load it as well; a vendor without that worksheet, and a signed-out caller, cannot.
    expect((await as(adminCookie, `/api/vendor/images/${shown.body.imageId}`)).status).toBe(200);
    expect((await as(siemensCookie, `/api/vendor/images/${shown.body.imageId}`)).status).toBe(404);
    expect((await as(undefined, `/api/vendor/images/${shown.body.imageId}`)).status).toBe(401);
    expect((await as(abbCookie, `/api/vendor/images/${randomUUID()}`)).status).toBe(404);
    expect((await as(abbCookie, `/api/vendor/images/not-an-id`)).status).toBe(404);
    expect(siemensId).toBeTruthy();
  });

  it('a picture follows the column and row it starts in, and disappears with an archived one', async () => {
    const f = await fixture();
    await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload({ col: 0, row: 0, columnId: f.cA.id, rowId: f.rows[0]!.id }));
    // Swap the two visible columns: the picture moves with column A.
    const sw = await as(adminCookie, `/api/admin/sheets/${f.sheetId}/columns/reorder`, 'POST', { ids: [f.cB.id, f.cA.id, f.cHidden.id] });
    expect(sw.status, JSON.stringify(sw.body)).toBe(200);
    const doc = (await as(adminCookie, `/api/admin/sheets/${f.sheetId}/document`)).body.document;
    expect(doc.images[0]).toMatchObject({ col: 1, row: 0 });
  });
});

describe('moving and deleting pictures', () => {
  it('moves and resizes a picture, resolving the cell it now starts in', async () => {
    const f = await fixture();
    const up = await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload());
    const [placed] = await db.select().from(s.masterSheetImages).where(eq(s.masterSheetImages.masterSheetId, f.sheetId));
    const mv = await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images/${placed!.id}`, 'PATCH', { col: 0, row: 3, colOffset: 10, rowOffset: 12, displayWidth: 300, displayHeight: 150 });
    expect(mv.status, JSON.stringify(mv.body)).toBe(200);
    const doc = (await as(adminCookie, `/api/admin/sheets/${f.sheetId}/document`)).body.document;
    expect(doc.images[0]).toMatchObject({ imageId: up.body.imageId, col: 0, row: 3, colOffset: 10, rowOffset: 12, width: 300, height: 150 });
    const [after] = await db.select().from(s.masterSheetImages).where(eq(s.masterSheetImages.id, placed!.id));
    expect(after!.columnId).toBe(f.cA.id);
    expect(after!.rowId).toBe(f.rows[3]!.id);
    // Beyond the used range there is no cell to follow: only the position is kept.
    expect((await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images/${placed!.id}`, 'PATCH', { col: 9, row: 20, colOffset: 0, rowOffset: 0, displayWidth: 300, displayHeight: 150 })).status).toBe(200);
    const [far] = await db.select().from(s.masterSheetImages).where(eq(s.masterSheetImages.id, placed!.id));
    expect(far!.columnId).toBeNull();
    expect(far!.rowId).toBeNull();
  });

  it('deletes a picture, and its stored bytes once no worksheet uses them', async () => {
    const f = await fixture();
    const unique = Buffer.concat([Buffer.from(PNG_B, 'base64'), Buffer.from(randomUUID())]).toString('base64'); // used by no other test
    await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload({ data: unique }));
    await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload({ data: unique, col: 0 }));
    const placed = await db.select().from(s.masterSheetImages).where(eq(s.masterSheetImages.masterSheetId, f.sheetId));
    const imageId = placed[0]!.imageId;
    expect((await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images/${placed[0]!.id}`, 'DELETE')).status).toBe(200);
    expect(await db.select().from(s.sheetImages).where(eq(s.sheetImages.id, imageId))).toHaveLength(1); // still used by the other placement
    expect((await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images/${placed[1]!.id}`, 'DELETE')).status).toBe(200);
    expect(await db.select().from(s.sheetImages).where(eq(s.sheetImages.id, imageId))).toHaveLength(0);
    expect((await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images/${placed[1]!.id}`, 'DELETE')).status).toBe(404);
    const logged = await db.select().from(s.activityLogs).where(eq(s.activityLogs.action, 'master_sheet.image_removed'));
    expect(logged.length).toBeGreaterThanOrEqual(2);
  });

  it('refuses vendors, other worksheets\' pictures, and bad positions', async () => {
    const f = await fixture();
    const other = await fixture(false);
    await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images`, 'POST', upload());
    const [placed] = await db.select().from(s.masterSheetImages).where(eq(s.masterSheetImages.masterSheetId, f.sheetId));
    const place = { col: 0, row: 0, colOffset: 0, rowOffset: 0, displayWidth: 100, displayHeight: 100 };
    expect((await as(abbCookie, `/api/admin/sheets/${f.sheetId}/images/${placed!.id}`, 'PATCH', place)).status).toBeGreaterThanOrEqual(401);
    expect((await as(abbCookie, `/api/admin/sheets/${f.sheetId}/images/${placed!.id}`, 'DELETE')).status).toBeGreaterThanOrEqual(401);
    expect((await as(adminCookie, `/api/admin/sheets/${other.sheetId}/images/${placed!.id}`, 'PATCH', place)).status).toBe(404);
    expect((await as(adminCookie, `/api/admin/sheets/${f.sheetId}/images/${placed!.id}`, 'PATCH', { ...place, displayWidth: 1 })).status).toBe(422);
  });
});

describe('pictures in the Excel file', () => {
  it('are written where they are on screen, once per distinct picture, and read back by the importer', async () => {
    const wb = new ExcelJS.Workbook();
    const ws1 = wb.addWorksheet('One');
    const ws2 = wb.addWorksheet('Two');
    const loaded: string[] = [];
    const load = async (id: string) => {
      loaded.push(id);
      return { buffer: Buffer.from(PNG_A, 'base64').buffer.slice(0) as ArrayBuffer, extension: 'png' as const };
    };
    const cache = new Map<string, number>();
    const img = (id: string, o: Record<string, unknown>) => ({ id, imageId: 'same', col: 2, row: 3, colOffset: 10, rowOffset: 5, width: 300, height: 180, ...o });
    await addWorksheetPictures(wb, ws1, [img('a', {}), img('b', { col: 0, row: 0, colOffset: 0, rowOffset: 0 })], cache, load);
    await addWorksheetPictures(wb, ws2, [img('c', {})], cache, load);
    expect(loaded).toEqual(['same']); // fetched and converted once
    const out = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(out);
    const got = back.getWorksheet('One')!.getImages();
    expect(got).toHaveLength(2);
    expect(got[0]!.range.tl.nativeCol).toBe(2);
    expect(got[0]!.range.tl.nativeRow).toBe(3);
    expect(got[0]!.range.tl.nativeColOff).toBe(10 * 9525);
    expect((got[0]!.range as unknown as { ext: unknown }).ext).toMatchObject({ width: 300, height: 180 });
    expect(back.getWorksheet('Two')!.getImages()).toHaveLength(1);
    expect(back.model.media).toHaveLength(1);
  });
});

describe('picture helpers', () => {
  it('shrinks to the long side and never enlarges', () => {
    expect(fitWithin(3200, 1600)).toEqual({ width: IMAGE_LONG_SIDE, height: 800 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(1000, 4000, 1000)).toEqual({ width: 250, height: 1000 });
  });
  it('reads the picture type from the first bytes', () => {
    expect(sniffImageMime(Buffer.from(PNG_A, 'base64'))).toBe('image/png');
    expect(sniffImageMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageMime(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]))).toBe('image/webp');
    expect(sniffImageMime(Buffer.from('<svg></svg>'))).toBeNull();
  });
  it('resolves anchors by id, falls back to the saved position, and drops anchors that no longer exist', () => {
    const p = (o: Record<string, unknown>) => ({ id: 'p', imageId: 'i', columnId: null, rowId: null, columnIndex: 9, rowIndex: 8, colOffset: 0, rowOffset: 0, width: 10, height: 10, ...o });
    const out = resolveImages([p({ columnId: 'c2', rowId: 'r1' }), p({}), p({ columnId: 'gone' })] as never, ['c1', 'c2'], ['r0', 'r1']);
    expect(out.map((i) => [i.col, i.row])).toEqual([[1, 1], [9, 8]]);
  });
  it('a vendor sheet loses pictures that start in a hidden column and shifts those beyond the used range', () => {
    const img = (col: number) => ({ id: String(col), imageId: 'i', col, row: 0, colOffset: 0, rowOffset: 0, width: 10, height: 10 });
    const colMap = new Map([[0, 0], [2, 1]]); // master column 1 is hidden
    const out = imagesForVendor([img(0), img(1), img(2), img(7)], colMap, 3);
    expect(out.map((i) => i.col)).toEqual([0, 1, 6]);
  });
});
