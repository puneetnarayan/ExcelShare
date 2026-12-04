import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as s from '../server/db/schema/index.js';
import type { Database } from '../server/db/client.js';
import { createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let graph: Awaited<ReturnType<typeof seedWorkbookGraph>>;
let basics: Awaited<ReturnType<typeof seedBasics>>;

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  basics = await seedBasics(db);
  graph = await seedWorkbookGraph(db, [basics.abb.id, basics.siemens.id]);
});
afterAll(() => t.close());

const sqlstate = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string } };
  return String(x.code ?? x.cause?.code);
};

describe('migrations', () => {
  it('create all 19 specified entities plus sessions', async () => {
    const res = await db.execute(sql`select table_name from information_schema.tables where table_schema='public' order by 1`);
    const names = (res as unknown as { rows: { table_name: string }[] }).rows.map((r) => r.table_name);
    for (const n of ['users','vendors','vendor_members','departments','procurement_categories','master_workbooks','master_sheets','master_columns','master_rows','master_cells','vendor_assignments','vendor_workbooks','vendor_sheets','vendor_responses','submissions','schema_versions','sync_jobs','activity_logs','cell_change_history','sessions']) {
      expect(names).toContain(n);
    }
  });
});

describe('relational integrity', () => {
  it('lets several vendors share one master and keeps their responses separate', async () => {
    const [v1, v2] = graph.workbooks;
    const mk = async (wbId: string, value: string) => {
      const [vs] = await db.insert(s.vendorSheets).values({ vendorWorkbookId: wbId, masterWorkbookId: graph.master.id, masterSheetId: graph.sheet.id }).returning();
      await db.insert(s.vendorResponses).values({ vendorSheetId: vs!.id, masterSheetId: graph.sheet.id, masterRowId: graph.row.id, masterColumnId: graph.col.id, value });
    };
    await mk(v1!.id, '100');
    await mk(v2!.id, '120');
    const res = await db.select().from(s.vendorResponses).where(eq(s.vendorResponses.masterRowId, graph.row.id));
    expect(res.map((r) => r.value).sort()).toEqual(['100', '120']);
    expect(res.every((r) => typeof r.value === 'string')).toBe(true);
  });

  it('rejects a second assignment of the same vendor to the same master (unique)', async () => {
    await expect(db.insert(s.vendorAssignments).values({ masterWorkbookId: graph.master.id, vendorId: basics.abb.id })).rejects.toSatisfy((e) => sqlstate(e) === '23505');
  });

  it('rejects a vendor workbook whose vendor differs from its assignment (composite FK)', async () => {
    const [third] = await db.insert(s.vendors).values({ code: 'THIRD', name: 'Third Vendor' }).returning();
    const [a] = await db.insert(s.vendorAssignments).values({ masterWorkbookId: graph.master.id, vendorId: third!.id }).returning();
    // Same assignment, but claiming a DIFFERENT vendor: no matching (id, master, vendor) triple exists.
    await expect(
      db.insert(s.vendorWorkbooks).values({ assignmentId: a!.id, masterWorkbookId: graph.master.id, vendorId: basics.siemens.id, code: 'X_BAD', name: 'bad' }),
    ).rejects.toSatisfy((e) => sqlstate(e) === '23503');
    await expect(
      db.insert(s.vendorWorkbooks).values({ assignmentId: a!.id, masterWorkbookId: graph.master.id, vendorId: third!.id, code: 'X_OK', name: 'ok' }),
    ).resolves.toBeDefined();
  });

  it('rejects a cell whose row belongs to a different sheet (composite FK)', async () => {
    const [other] = await db.insert(s.masterSheets).values({ masterWorkbookId: graph.master.id, name: 'Commercial', position: 2, introducedVersion: 1 }).returning();
    await expect(
      db.insert(s.masterCells).values({ sheetId: other!.id, rowId: graph.row.id, columnId: graph.col.id, value: 'x' }),
    ).rejects.toSatisfy((e) => sqlstate(e) === '23503');
  });

  it('enforces unique active sheet names but allows reuse after archiving', async () => {
    await expect(db.insert(s.masterSheets).values({ masterWorkbookId: graph.master.id, name: 'technical', position: 9, introducedVersion: 1 })).rejects.toSatisfy((e) => sqlstate(e) === '23505');
    await db.update(s.masterSheets).set({ archivedAt: new Date(), archivedVersion: 2 }).where(eq(s.masterSheets.id, graph.sheet.id));
    await expect(db.insert(s.masterSheets).values({ masterWorkbookId: graph.master.id, name: 'Technical', position: 9, introducedVersion: 2 })).resolves.toBeDefined();
  });

  it('requires archived_at and archived_version to be set together', async () => {
    await expect(db.update(s.masterRows).set({ archivedAt: new Date() }).where(eq(s.masterRows.id, graph.row.id))).rejects.toSatisfy((e) => sqlstate(e) === '23514');
  });

  it('refuses to delete a referenced vendor (archive, do not destroy)', async () => {
    // 23001 = restrict_violation, 23503 = foreign_key_violation: both mean "blocked".
    await expect(db.delete(s.vendors).where(eq(s.vendors.id, basics.abb.id))).rejects.toSatisfy((e) => ['23001', '23503'].includes(sqlstate(e)));
  });

  it('enforces case-insensitive unique emails and one vendor per user', async () => {
    await expect(db.insert(s.users).values({ email: 'ADMIN@example.test', passwordHash: 'x', displayName: 'dup', role: 'ADMIN' })).rejects.toSatisfy((e) => sqlstate(e) === '23505');
    await expect(db.insert(s.vendorMembers).values({ vendorId: basics.siemens.id, userId: basics.abbUser.id })).rejects.toSatisfy((e) => sqlstate(e) === '23505');
  });
});

describe('cell value storage', () => {
  it('round-trips text, numbers, booleans and null without type coercion', async () => {
    const [sh] = await db.insert(s.masterSheets).values({ masterWorkbookId: graph.master.id, name: 'Types', position: 5, introducedVersion: 1 }).returning();
    const [col] = await db.insert(s.masterColumns).values({ sheetId: sh!.id, header: 'v', position: 1, introducedVersion: 1 }).returning();
    const samples = ['100', 100, 'true', true, '', 'null', null, '{"a":1}', 12.5, 'Yes'];
    for (const [i, value] of samples.entries()) {
      const [row] = await db.insert(s.masterRows).values({ sheetId: sh!.id, position: i, introducedVersion: 1 }).returning();
      const [cell] = await db.insert(s.masterCells).values({ sheetId: sh!.id, rowId: row!.id, columnId: col!.id, value }).returning();
      const [back] = await db.select().from(s.masterCells).where(eq(s.masterCells.id, cell!.id));
      expect(back!.value, `stored ${JSON.stringify(value)}`).toBe(value);
      expect(typeof back!.value).toBe(typeof value);
    }
  });
});

describe('append-only audit tables', () => {
  it('rejects UPDATE and DELETE on activity_logs and cell_change_history', async () => {
    await db.insert(s.activityLogs).values({ action: 'test.event', entityType: 'test' });
    await expect(db.update(s.activityLogs).set({ action: 'tampered' })).rejects.toThrow();
    await expect(db.delete(s.activityLogs)).rejects.toThrow();

    const [wb] = graph.workbooks;
    const [live] = await db.select().from(s.masterSheets).where(eq(s.masterSheets.name, 'Technical')).limit(1);
    const [lrow] = await db.insert(s.masterRows).values({ sheetId: live!.id, position: 1, introducedVersion: 2 }).returning();
    const [lcol] = await db.insert(s.masterColumns).values({ sheetId: live!.id, header: 'C', position: 1, introducedVersion: 2 }).returning();
    await db.insert(s.cellChangeHistory).values({ scope: 'VENDOR', masterWorkbookId: graph.master.id, vendorWorkbookId: wb!.id, sheetId: live!.id, rowId: lrow!.id, columnId: lcol!.id, newValue: '1' });
    await expect(db.update(s.cellChangeHistory).set({ newValue: '2' })).rejects.toThrow();
    await expect(db.delete(s.cellChangeHistory)).rejects.toThrow();
  });

  it('keeps cell_change_history scope consistent with vendor_workbook_id', async () => {
    const [live] = await db.select().from(s.masterSheets).where(eq(s.masterSheets.name, 'Technical')).limit(1);
    const [r] = await db.select().from(s.masterRows).where(eq(s.masterRows.sheetId, live!.id)).limit(1);
    const [c] = await db.select().from(s.masterColumns).where(eq(s.masterColumns.sheetId, live!.id)).limit(1);
    await expect(
      db.insert(s.cellChangeHistory).values({ scope: 'VENDOR', masterWorkbookId: graph.master.id, sheetId: live!.id, rowId: r!.id, columnId: c!.id }),
    ).rejects.toSatisfy((e) => sqlstate(e) === '23514');
  });
});
