import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Database } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { compareWorkbook } from '../server/services/comparison.js';
import { masterDocFingerprint, masterKeyOf, vendorDocFingerprint } from '../server/services/doc-etag.js';
import { keepMasterDocument, keptMasterDocument, masterDocumentsKept } from '../server/services/master-doc-cache.js';
import { getWorkbook } from '../server/services/master-workbooks.js';
import { getSheetDocument } from '../server/services/sheet-document.js';
import { recordUsage } from '../server/services/usage.js';
import { getAdminVendorSheetDocument } from '../server/services/vendor-review.js';
import { listSheetsFor } from '../server/services/vendor-sheets.js';
import { changeReadsOtherSheets, docReadsOtherSheets, splitForOpening } from '../src/live/sheet/opening.js';
import { createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let g: Awaited<ReturnType<typeof seedWorkbookGraph>>;
let sheetId = '';
let wbId = '';
let cell = { rowId: '', columnId: '' };
beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  const basics = await seedBasics(db);
  g = await seedWorkbookGraph(db, [basics.abb.id]);
  sheetId = g.sheet.id;
  wbId = g.workbooks[0]!.id;
  if (!(await listSheetsFor(db, wbId)).length) await db.insert(s.vendorSheets).values({ vendorWorkbookId: wbId, masterWorkbookId: g.master.id, masterSheetId: sheetId });
  const [col] = await db.insert(s.masterColumns).values({ sheetId, header: 'Extra', position: 50, owner: 'VENDOR', introducedVersion: 1 }).returning();
  const [row] = await db.insert(s.masterRows).values({ sheetId, position: 50, introducedVersion: 1 }).returning();
  cell = { rowId: row!.id, columnId: col!.id };
  await db.insert(s.masterCells).values({ sheetId, ...cell, value: 'before' });
});
afterAll(() => t.close());

/** The text of every statement sent while `run` works. */
async function statements(run: () => Promise<unknown>): Promise<string[]> {
  const client = (db as unknown as { $client: { query: (...a: unknown[]) => unknown } }).$client;
  const spy = vi.spyOn(client, 'query');
  try {
    await run();
    return spy.mock.calls.map((c) => String(typeof c[0] === 'string' ? c[0] : (c[0] as { text?: string })?.text));
  } finally {
    spy.mockRestore();
  }
}

describe('master worksheets kept in server memory', () => {
  it('uses the same key for a vendor copy and the master itself', async () => {
    const own = await masterDocFingerprint(db, sheetId);
    expect(own).toBeTruthy();
    expect(masterKeyOf(await vendorDocFingerprint(db, wbId, sheetId))).toBe(own);
    expect(masterKeyOf(null)).toBeNull();
  });

  it('does not read the master cells again after a vendor answer, and shows that answer', async () => {
    const open = async () => getAdminVendorSheetDocument(db, wbId, sheetId, masterKeyOf(await vendorDocFingerprint(db, wbId, sheetId)));
    const readsCells = (list: string[]) => list.some((q) => /from master_cells|"master_cells"/.test(q) && !/count\(\*\)/.test(q));
    expect(readsCells(await statements(open))).toBe(true);
    const [vs] = await db.select().from(s.vendorSheets).where(and(eq(s.vendorSheets.vendorWorkbookId, wbId), eq(s.vendorSheets.masterSheetId, sheetId)));
    await db.insert(s.vendorResponses).values({ vendorSheetId: vs!.id, masterSheetId: sheetId, masterRowId: cell.rowId, masterColumnId: cell.columnId, value: 'answer', version: 1 } as never);
    let doc = await open();
    expect(readsCells(await statements(async () => (doc = await open())))).toBe(false);
    expect(doc.cells.some((c) => c.v === 'answer')).toBe(true);
    // Exactly what a fresh read gives.
    expect(doc).toEqual(await getAdminVendorSheetDocument(db, wbId, sheetId));
  });

  it('reads again as soon as the master changed, and never shares a copy that a caller can alter', async () => {
    const read = async () => getSheetDocument(db, sheetId, await masterDocFingerprint(db, sheetId));
    const first = await read();
    first.cells.length = 0;
    first.columns[0]!.header = 'spoilt';
    const second = await read();
    expect(second.cells.some((c) => c.v === 'before')).toBe(true);
    expect(second.columns[0]!.header).not.toBe('spoilt');
    await db.update(s.masterCells).set({ value: 'after', version: sql`${s.masterCells.version} + 1`, updatedAt: new Date(Date.now() + 1000) }).where(eq(s.masterCells.rowId, cell.rowId));
    const third = await read();
    expect(third.cells.some((c) => c.v === 'after')).toBe(true);
    expect(third.cells.some((c) => c.v === 'before')).toBe(false);
  });

  it('opens a vendor copy with few statements, and a comparison needs no more of them for more worksheets', async () => {
    const key = masterKeyOf(await vendorDocFingerprint(db, wbId, sheetId));
    keepMasterDocument(sheetId, 'another version', {} as never);
    expect((await statements(() => getAdminVendorSheetDocument(db, wbId, sheetId, key))).length).toBe(3); // the vendor's part, the master worksheet, its changes
    expect((await statements(() => getAdminVendorSheetDocument(db, wbId, sheetId, key))).length).toBe(1);
    const count = async () => {
      for (const { id } of await db.select({ id: s.masterSheets.id }).from(s.masterSheets)) keepMasterDocument(id, 'another version', {} as never);
      return (await statements(() => compareWorkbook(db, g.master.id, {}))).length;
    };
    const before = await count();
    await db.insert(s.masterSheets).values([1, 2, 3].map((i) => ({ masterWorkbookId: g.master.id, name: `More ${i}`, position: 90 + i, introducedVersion: 1 })));
    expect(await count()).toBe(before);
    expect(before).toBeLessThanOrEqual(13); // one of them: what was added to or removed from each vendor's workbook
    await db.delete(s.masterSheets).where(sql`${s.masterSheets.name} like 'More %'`);
  });

  it('drops the oldest copies when the memory allowance is used', () => {
    const big = { cells: [], name: 'x'.repeat(9_000_000) } as never;
    for (let i = 0; i < 6; i++) keepMasterDocument(`big-${i}`, 'k', big);
    expect(masterDocumentsKept().chars).toBeLessThanOrEqual(40_000_000);
    expect(keptMasterDocument('big-0', 'k')).toBeNull();
    expect(keptMasterDocument('big-5', 'k')).not.toBeNull();
    expect(keptMasterDocument('big-5', 'other')).toBeNull();
  });
});

describe('usage log', () => {
  const input = { method: 'GET', path: '/api/admin/dashboard', page: '/admin', actor: 'admin', counter: { queries: 2, bytes: 2048 }, ms: 10, tab: 'tab-a', view: '1' };
  it('writes both logs with one statement', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.9);
    const sent = await statements(() => recordUsage(db, input));
    vi.restoreAllMocks();
    expect(sent.filter((q) => /network_usage/.test(q))).toHaveLength(1);
    await recordUsage(db, input);
    const count = async (q: ReturnType<typeof sql>) => Number(((await db.execute(q)) as unknown as { rows: { n: number }[] }).rows[0]!.n);
    expect(await count(sql`select count(*) as n from network_usage_events`)).toBe(2);
    expect(await count(sql`select calls as n from network_usage`)).toBe(2);
  });
});

describe('worksheets loaded when their tab is opened', () => {
  it('tells the page which worksheets have pictures', async () => {
    expect((await listSheetsFor(db, wbId))[0]).toMatchObject({ id: sheetId, extra: false, pictures: false });
    expect((await getWorkbook(db, g.master.id)).sheets[0]).toMatchObject({ pictures: false });
  });
  it('loads the first worksheet and those with pictures at once', () => {
    const list = [
      { id: 'a', name: 'A', pictures: false },
      { id: 'b', name: 'B', pictures: false, extra: true },
      { id: 'c', name: 'C', pictures: true },
      { id: 'd', name: 'D' }, // not known: loaded at once
    ];
    const r = splitForOpening(list);
    expect(r.now.map((x) => x.id)).toEqual(['a', 'c', 'd']);
    expect(r.later).toEqual([{ id: 'b', name: 'B', extra: true }]);
  });
  it('recognises formulas that read another worksheet', () => {
    expect(docReadsOtherSheets({ cells: [{ r: 0, c: 0, v: 1, f: '=A1+1' }] } as never)).toBe(false);
    expect(docReadsOtherSheets({ cells: [{ r: 0, c: 0, v: 1, f: "='Sheet 2'!A1" }] } as never)).toBe(true);
    expect(changeReadsOtherSheets({ 0: { 1: { f: '=B!A1' } } })).toBe(true);
    expect(changeReadsOtherSheets({ 0: { 1: { v: 'Done!' } }, 1: null })).toBe(false);
    expect(changeReadsOtherSheets(undefined)).toBe(false);
  });
});
