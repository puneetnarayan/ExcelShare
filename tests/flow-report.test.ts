import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { selectFlow, selectionOptions, stageOf } from '../src/live/flow-model.js';
import { addReviewColumn } from '../server/services/review-columns.js';
import { flowReport } from '../server/services/reports.js';
import { createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let basics: Awaited<ReturnType<typeof seedBasics>>;
let graph: Awaited<ReturnType<typeof seedWorkbookGraph>>;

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

describe('flow report', () => {
  it('lists the package and its vendor file; an untouched file is UNTOUCHED', async () => {
    const r = await flowReport(db);
    const pkg = r.packages.find((p) => p.id === graph.master.id)!;
    expect(pkg.points).toBe(0); // no Admin review column yet
    const f = r.files.find((x) => x.packageId === graph.master.id && x.vendorId === basics.abb.id)!;
    expect(f.answered).toBe(0);
    expect(stageOf(f, pkg.points)).toBe('UNTOUCHED');
  });

  it('counts answers, closed points and comments, and finds the file by package, vendor or e-mail', async () => {
    const actor = { id: basics.admin.id, email: basics.admin.email, displayName: 'Admin', role: 'ADMIN' } as never;
    await addReviewColumn(db, actor, graph.master.id, undefined, {} as never);
    const [rev] = await db.select().from(s.masterColumns).where(eq(s.masterColumns.sheetId, graph.sheet.id));
    const cols = await db.select().from(s.masterColumns).where(eq(s.masterColumns.sheetId, graph.sheet.id));
    const review = cols.find((c) => (c.options as { adminReview?: boolean } | null)?.adminReview) ?? rev!;
    const vs = (await db.select().from(s.vendorSheets).where(eq(s.vendorSheets.vendorWorkbookId, graph.workbooks[0]!.id)))[0]!;
    await db.insert(s.vendorResponses).values([
      { vendorSheetId: vs.id, masterSheetId: graph.sheet.id, masterRowId: graph.row.id, masterColumnId: graph.col.id, value: 'abc' },
      { vendorSheetId: vs.id, masterSheetId: graph.sheet.id, masterRowId: graph.row.id, masterColumnId: review.id, value: 'Point closed' },
    ]);
    await db.update(s.vendorWorkbooks).set({ status: 'SUBMITTED' }).where(eq(s.vendorWorkbooks.id, graph.workbooks[0]!.id));
    await db.update(s.vendors).set({ contactEmail: 'Boss@ABB.test' }).where(eq(s.vendors.id, basics.abb.id));
    const r = await flowReport(db);
    const pkg = r.packages.find((p) => p.id === graph.master.id)!;
    const f = r.files.find((x) => x.packageId === graph.master.id && x.vendorId === basics.abb.id)!;
    expect(pkg.points).toBeGreaterThan(0);
    expect(f.answered).toBe(1); // the review column is not an answer
    expect(f.closed).toBe(1);
    expect(f.commented).toBe(0);
    expect(f.toEmail).toBe('boss@abb.test');
    // every point closed -> the file is closed; otherwise it waits for review
    expect(stageOf(f, 1)).toBe('CLOSED');
    expect(stageOf(f, 5)).toBe('SUBMITTED');
    expect(selectFlow(r, 'email', 'boss@abb.test').files.map((x) => x.vendorId)).toContain(basics.abb.id);
    expect(selectFlow(r, 'vendor', basics.abb.id).packages.map((p) => p.id)).toContain(graph.master.id);
    expect(selectFlow(r, 'package', graph.master.id).files.length).toBeGreaterThan(0);
    expect(selectionOptions(r, 'email')).toContainEqual({ value: 'boss@abb.test', label: 'boss@abb.test' });
  });
});
