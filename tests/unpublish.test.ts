import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { createRows, setCell, updateColumn, updateWorkbook } from '../server/services/master-workbooks.js';
import { getVendorSheetDocument } from '../server/services/vendor-sheets.js';
import { createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let basics: Awaited<ReturnType<typeof seedBasics>>;
let graph: Awaited<ReturnType<typeof seedWorkbookGraph>>;

const meta = {} as never;
beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  basics = await seedBasics(db);
  graph = await seedWorkbookGraph(db, [basics.abb.id]);
  for (const wb of graph.workbooks) await db.insert(s.vendorSheets).values({ vendorWorkbookId: wb.id, masterWorkbookId: graph.master.id, masterSheetId: graph.sheet.id });
}, 60_000);
afterAll(async () => {
  await t.close();
});

const statusOf = async () => (await db.select({ status: s.masterWorkbooks.status, v: s.masterWorkbooks.currentVersion }).from(s.masterWorkbooks).where(eq(s.masterWorkbooks.id, graph.master.id)))[0]!;

describe('publish / unpublish and live master changes', () => {
  it('publishes, unpublishes (data kept) and publishes again', async () => {
    const actor = { id: basics.admin.id, email: basics.admin.email, displayName: 'Admin', role: 'ADMIN' } as never;
    await expect(updateWorkbook(db, graph.master.id, { publish: false } as never, actor, meta)).rejects.toThrow(/published/i);
    await updateWorkbook(db, graph.master.id, { publish: true } as never, actor, meta);
    expect(await statusOf()).toEqual({ status: 'PUBLISHED', v: 1 });
    await updateWorkbook(db, graph.master.id, { publish: false } as never, actor, meta);
    expect(await statusOf()).toEqual({ status: 'DRAFT', v: 1 });
    await updateWorkbook(db, graph.master.id, { publish: true } as never, actor, meta);
    expect(await statusOf()).toEqual({ status: 'PUBLISHED', v: 2 });
  });

  it('a vendor opening the file after any master change sees the new content, rows and column width', async () => {
    const actor = { id: basics.admin.id, email: basics.admin.email, displayName: 'Admin', role: 'ADMIN' } as never;
    const abbUser = { id: basics.abbUser.id, email: basics.abbUser.email, displayName: 'ABB User', role: 'VENDOR_MEMBER', vendor: { id: basics.abb.id } } as never;
    const open = () => getVendorSheetDocument(db, abbUser, graph.workbooks[0]!.id, graph.sheet.id);
    const before = await open();
    await updateWorkbook(db, graph.master.id, { publish: false } as never, actor, meta); // unpublished: edits still flow through
    await updateColumn(db, graph.col.id, { width: 333 } as never, actor, meta);
    await createRows(db, graph.sheet.id, 2, actor, meta);
    await setCell(db, graph.row.id, graph.col.id, { value: 'NEW-TEXT' } as never, actor);
    const after = await open();
    expect(after.rows.length).toBe(before.rows.length + 2);
    expect(after.columns.find((c) => c.id === graph.col.id)?.width).toBe(333);
    expect(after.cells.some((c) => c.v === 'NEW-TEXT')).toBe(true);
  });
});
