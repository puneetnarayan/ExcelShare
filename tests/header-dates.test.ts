import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '../shared/schemas/auth.js';
import type { Database } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { getSheetDocument } from '../server/services/sheet-document.js';
import { getVendorSheetDocument } from '../server/services/vendor-sheets.js';
import { getAdminVendorSheetDocument } from '../server/services/vendor-review.js';
import { createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';
import { formatHeaderDate } from '../shared/header-date.js';

let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let g: Awaited<ReturnType<typeof seedWorkbookGraph>>;
let abb: SessionUser;
const D = (iso: string) => new Date(iso);

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  const b = await seedBasics(db);
  g = await seedWorkbookGraph(db, [b.abb.id]);
  abb = { id: b.abbUser.id, email: b.abbUser.email, displayName: b.abbUser.displayName, role: b.abbUser.role, vendor: { id: b.abb.id, code: b.abb.code, name: b.abb.name }, mustChangePassword: false };
  await db.insert(s.vendorSheets).values({ vendorWorkbookId: g.workbooks[0]!.id, masterWorkbookId: g.master.id, masterSheetId: g.sheet.id });
});
afterAll(async () => t.close());

describe('header dates and locks', () => {
  it('formats short dates for headers', () => {
    expect(formatHeaderDate('2026-12-05T10:00:00Z')).toMatch(/^0[4-5]-Dec-2026$/);
    expect(formatHeaderDate('2025-03-09T12:00:00Z')).toMatch(/^(09|10)-Mar-2025$/);
    expect(formatHeaderDate('nonsense')).toBe('');
  });

  it('master document: a column/row is dated by its newest cell edit or its own change', async () => {
    await db.update(s.masterColumns).set({ updatedAt: D('2026-01-10T00:00:00Z') }).where(sqlId(s.masterColumns.id, g.col.id));
    await db.update(s.masterRows).set({ updatedAt: D('2026-01-11T00:00:00Z') }).where(sqlId(s.masterRows.id, g.row.id));
    let doc = await getSheetDocument(db, g.sheet.id);
    expect(doc.columns[0]!.changedAt).toBe('2026-01-10T00:00:00.000Z');
    expect(doc.rows[0]!.changedAt).toBe('2026-01-11T00:00:00.000Z');
    await db.insert(s.masterCells).values({ sheetId: g.sheet.id, rowId: g.row.id, columnId: g.col.id, value: 'x', updatedAt: D('2026-02-01T00:00:00Z') });
    doc = await getSheetDocument(db, g.sheet.id);
    expect(doc.columns[0]!.changedAt).toBe('2026-02-01T00:00:00.000Z');
    expect(doc.rows[0]!.changedAt).toBe('2026-02-01T00:00:00.000Z');
  });

  it('vendor document: vendor work dates the column/row; submission replaces it with the submission date', async () => {
    const wbId = g.workbooks[0]!.id;
    const [vs] = await db.select().from(s.vendorSheets);
    await db.insert(s.vendorResponses).values({ vendorSheetId: vs!.id, masterSheetId: g.sheet.id, masterRowId: g.row.id, masterColumnId: g.col.id, value: 5, updatedAt: D('2026-03-01T00:00:00Z') });
    let doc = await getVendorSheetDocument(db, abb, wbId, g.sheet.id);
    expect(doc.columns[0]).toMatchObject({ changedAt: '2026-03-01T00:00:00.000Z', changedKind: 'changed' });
    expect(doc.rows[0]).toMatchObject({ changedAt: '2026-03-01T00:00:00.000Z', changedKind: 'changed' });

    await db.insert(s.submissions).values({ vendorWorkbookId: wbId, roundNumber: 1, status: 'SUBMITTED', syncedVersion: 0, submittedBy: abb.id, submittedAt: D('2026-03-05T00:00:00Z'), createdAt: D('2026-03-05T00:00:00Z') });
    doc = await getVendorSheetDocument(db, abb, wbId, g.sheet.id);
    expect(doc.columns[0]).toMatchObject({ changedAt: '2026-03-05T00:00:00.000Z', changedKind: 'submitted' });
    expect(doc.rows[0]).toMatchObject({ changedAt: '2026-03-05T00:00:00.000Z', changedKind: 'submitted' });

    // Work after the submission is a plain change again; the second submission dates it.
    await db.update(s.vendorResponses).set({ updatedAt: D('2026-03-10T00:00:00Z') });
    doc = await getVendorSheetDocument(db, abb, wbId, g.sheet.id);
    expect(doc.columns[0]).toMatchObject({ changedAt: '2026-03-10T00:00:00.000Z', changedKind: 'changed' });
    await db.insert(s.submissions).values({ vendorWorkbookId: wbId, roundNumber: 2, status: 'SUBMITTED', syncedVersion: 0, submittedBy: abb.id, submittedAt: D('2026-03-12T00:00:00Z'), createdAt: D('2026-03-12T00:00:00Z') });
    doc = await getVendorSheetDocument(db, abb, wbId, g.sheet.id);
    expect(doc.columns[0]).toMatchObject({ changedAt: '2026-03-12T00:00:00.000Z', changedKind: 'submitted' });
  });

  it('a newer master change beats older vendor work', async () => {
    await db.update(s.masterCells).set({ updatedAt: D('2026-04-01T00:00:00Z') });
    const doc = await getVendorSheetDocument(db, abb, g.workbooks[0]!.id, g.sheet.id);
    expect(doc.columns[0]).toMatchObject({ changedAt: '2026-04-01T00:00:00.000Z', changedKind: 'changed' });
  });

  it("Admin's view of a vendor workbook keeps the vendor's lock state as a hint while everything stays editable", async () => {
    await db.update(s.masterRows).set({ isLocked: true });
    await db.update(s.masterColumns).set({ owner: 'MASTER' });
    const doc = await getAdminVendorSheetDocument(db, g.workbooks[0]!.id, g.sheet.id);
    expect(doc.columns[0]).toMatchObject({ owner: 'VENDOR', vendorLocked: true });
    expect(doc.rows[0]).toMatchObject({ isLocked: false, vendorLocked: true });
    await db.update(s.masterColumns).set({ owner: 'VENDOR' });
    await db.update(s.masterRows).set({ isLocked: false });
    const open = await getAdminVendorSheetDocument(db, g.workbooks[0]!.id, g.sheet.id);
    expect(open.columns[0]!.vendorLocked).toBe(false);
  });
});

import { eq } from 'drizzle-orm';
function sqlId(col: Parameters<typeof eq>[0], id: string) {
  return eq(col, id);
}
