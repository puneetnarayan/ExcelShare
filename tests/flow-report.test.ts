import { getVendorSheetDocument } from '../server/services/vendor-sheets.js';
import { eq, sql } from 'drizzle-orm';
import { isPointClosed } from '../shared/compare-status.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { filterFlow, focusSelection, selectFlow, selectionOptions, stageOf, summarise, daysBetween, trainStates, searchFlow, vendorsByStage } from '../src/live/flow-model.js';
import { addReviewColumn, reviewColumnState, undoReviewColumn } from '../server/services/review-columns.js';
import { loadVendorCopy } from '../server/services/vendor-copy.js';
import { applyWorkDates } from '../server/services/work-dates.js';
import { getSheetDocument } from '../server/services/sheet-document.js';
import { flowReport } from '../server/services/reports.js';
import { compareWorkbook } from '../server/services/comparison.js';
import { getAdminVendorSheetDocument } from '../server/services/vendor-review.js';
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
    expect(pkg.stateSince).toMatch(/^\d{4}-\d{2}-\d{2}T/); // when it entered its current status (here: created as a draft)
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

describe('train steps', () => {
  const base = { assignmentId: 'a', vendorWorkbookId: 'w', packageId: 'p', vendorId: 'v', vendorCode: 'V', vendorName: 'V', assignmentStatus: 'ACTIVE', toEmail: null, ccEmails: [], userEmails: [], status: 'NOT_STARTED', answered: 0, lastActivityAt: null, assignedAt: null, firstActivityAt: null, lastReviewAt: null, lastReopenedAt: null, round: 0, submittedAt: null, reviewedAt: null, closed: 0, commented: 0 };
  it('red when not working, amber when working, then submitted, approval and closure', () => {
    expect(trainStates(base, 4).working.tone).toBe('red');
    const working = trainStates({ ...base, answered: 2, status: 'IN_PROGRESS' }, 4);
    expect([working.working.tone, working.submitted.tone, working.approval.tone]).toEqual(['amber', 'grey', 'grey']);
    expect(trainStates({ ...base, answered: 2, status: 'SUBMITTED', round: 1 }, 4).working.tone).toBe('green');
    const sent = trainStates({ ...base, answered: 2, status: 'SUBMITTED', round: 1, closed: 1 }, 4);
    expect([sent.submitted.tone, sent.approval.tone, sent.approval.title, sent.approval.sub, sent.closure.title]).toEqual(['green', 'red', 'Under review', '1/4 closed', 'Open']);
    const back = trainStates({ ...base, answered: 2, status: 'REOPENED', round: 1, commented: 2 }, 4);
    expect([back.working.title, back.working.tone, back.submitted.title, back.approval.title, back.approval.tone]).toEqual(['Rework', 'orange', 'Not re-submitted', 'Changes requested', 'orange']);
    const done = trainStates({ ...base, answered: 2, status: 'SUBMITTED', round: 1, closed: 4 }, 4);
    expect([done.approval.title, done.closure.title]).toEqual(['Approved', 'Closed']);
  });
});


describe('search', () => {
  const pk = (id: string) => ({ id, code: `PKG_${id}`, name: `Name ${id}`, status: 'PUBLISHED', version: 1, categoryCode: 'C', categoryName: 'C', points: 0 });
  const fl = (a: string, p: string, v: string, mail: string) => ({ ...base0, assignmentId: a, packageId: p, vendorId: v, vendorCode: v, vendorName: `Vendor ${v}`, userEmails: [mail] });
  const base0 = { vendorWorkbookId: 'w', assignmentStatus: 'ACTIVE', toEmail: null, ccEmails: [], status: 'NOT_STARTED', answered: 0, lastActivityAt: null, assignedAt: null, firstActivityAt: null, lastReviewAt: null, lastReopenedAt: null, round: 0, submittedAt: null, reviewedAt: null, closed: 0, commented: 0 };
  const sel = { packages: [pk('1'), pk('2')], files: [fl('a', '1', 'ABB', 'x@abb.test'), fl('b', '2', 'SIE', 'y@sie.test')] };
  it('finds by vendor, e-mail or package and keeps only the matching rows', () => {
    expect(searchFlow(sel as never, '').files).toHaveLength(2);
    expect(searchFlow(sel as never, 'abb').files.map((f) => f.assignmentId)).toEqual(['a']);
    // The header's "Filter this page" box: same result for a word, nothing changes when it is empty, OR between words for either.
    expect(filterFlow(sel as never, '  ').files).toHaveLength(2);
    expect(filterFlow(sel as never, 'abb').files.map((f) => f.assignmentId)).toEqual(['a']);
    expect(filterFlow(sel as never, 'zzzz-nothing').files).toHaveLength(0);
    expect(searchFlow(sel as never, 'y@sie').packages.map((p) => p.id)).toEqual(['2']);
    expect(searchFlow(sel as never, 'PKG_2').files.map((f) => f.assignmentId)).toEqual(['b']);
    expect(searchFlow(sel as never, 'nothing').packages).toHaveLength(0);
  });
});

describe('statistics for the clicked package or vendor', () => {
  const file = (o: Record<string, unknown>) => ({ assignmentId: 'a', vendorWorkbookId: 'w', packageId: 'p1', vendorId: 'v1', vendorCode: 'V1', vendorName: 'V1', assignmentStatus: 'ACTIVE', toEmail: null, ccEmails: [], userEmails: [], status: 'NOT_STARTED', answered: 0, lastActivityAt: null, assignedAt: null, firstActivityAt: null, lastReviewAt: null, lastReopenedAt: null, round: 0, submittedAt: null, reviewedAt: null, closed: 0, commented: 0, ...o });
  const pkg = (id: string, points: number) => ({ id, code: id, name: id, status: 'PUBLISHED', version: 1, categoryCode: 'C', categoryName: 'C', points });
  const sel = {
    packages: [pkg('p1', 4), pkg('p2', 2)],
    files: [file({ assignmentId: 'a1', vendorId: 'v1' }), file({ assignmentId: 'a2', vendorId: 'v2', answered: 3, status: 'IN_PROGRESS', lastActivityAt: '2026-12-01T00:00:00Z' }), file({ assignmentId: 'a3', packageId: 'p2', vendorId: 'v1', status: 'SUBMITTED', round: 1, closed: 2, answered: 5, lastActivityAt: '2026-12-05T00:00:00Z' })],
  };
  it('overall numbers, then only the clicked package or vendor', () => {
    const all = summarise(sel as never);
    expect(all).toMatchObject({ packages: 2, vendors: 2, files: 3, answers: 8, points: 10, closed: 2, rounds: 1, lastActivity: '2026-12-05T00:00:00Z' });
    expect(all.byStage).toMatchObject({ UNTOUCHED: 1, WORKING: 1, CLOSED: 1 });
    const p1 = summarise(focusSelection(sel as never, { kind: 'package', id: 'p1' }));
    expect([p1.files, p1.packages, p1.byStage.WORKING]).toEqual([2, 1, 1]);
    const v1 = summarise(focusSelection(sel as never, { kind: 'vendor', id: 'v1' }));
    expect([v1.files, v1.packages, v1.answers]).toEqual([2, 2, 5]);
    expect(focusSelection(sel as never, null)).toBe(sel);
    const names = vendorsByStage(sel as never);
    expect(names.UNTOUCHED).toEqual(['V1']);
    expect(names.WORKING).toEqual(['V1']); // vendors are named by their own name, once per stage
    expect(names.CLOSED).toEqual(['V1']);
  });
});

describe('days in the train', () => {
  const base = { assignmentId: 'a', vendorWorkbookId: 'w', packageId: 'p', vendorId: 'v', vendorCode: 'V', vendorName: 'V', assignmentStatus: 'ACTIVE', toEmail: null, ccEmails: [], userEmails: [], status: 'NOT_STARTED', answered: 0, lastActivityAt: null, assignedAt: '2026-12-01T00:00:00Z', firstActivityAt: null, lastReviewAt: null, lastReopenedAt: null, round: 0, submittedAt: null, reviewedAt: null, closed: 0, commented: 0 };
  const now = Date.parse('2026-12-08T12:00:00Z');
  it('counts whole days and writes them in brackets', () => {
    expect(daysBetween('2026-12-01T00:00:00Z', '2026-12-06T23:00:00Z')).toBe(5);
    expect(daysBetween(null, now)).toBeNull();
    expect(trainStates(base, 0, now).working.sub).toBe('none yet (7 days since allotted)');
    const started = trainStates({ ...base, answered: 2, status: 'IN_PROGRESS', firstActivityAt: '2026-12-06T10:00:00Z' }, 0, now);
    expect(started.working.sub).toBe('2 answers saved (after 5 days)');
    expect(trainStates({ ...base, answered: 1, status: 'IN_PROGRESS', firstActivityAt: '2026-12-01T09:00:00Z' }, 0, now).working.sub).toBe('1 answer saved (same day)');
    const sent = { ...base, answered: 2, status: 'SUBMITTED', round: 1, submittedAt: '2026-12-05T00:00:00Z', firstActivityAt: '2026-12-02T00:00:00Z' };
    expect(trainStates(sent, 4, now).approval.sub).toBe('0/4 closed · waiting 3 days');
    const approved = trainStates({ ...sent, closed: 4, lastReviewAt: '2026-12-07T08:00:00Z' }, 4, now);
    expect(approved.approval.sub).toBe('4/4 closed (after 2 days)');
  });
});

describe('submitted days and rework rounds', () => {
  const base = { assignmentId: 'a', vendorWorkbookId: 'w', packageId: 'p', vendorId: 'v', vendorCode: 'V', vendorName: 'V', assignmentStatus: 'ACTIVE', toEmail: null, ccEmails: [], userEmails: [], status: 'SUBMITTED', answered: 3, lastActivityAt: null, assignedAt: '2026-12-01T00:00:00Z', firstActivityAt: '2026-12-02T00:00:00Z', lastReviewAt: null, lastReopenedAt: null, round: 1, submittedAt: '2026-12-07T00:00:00Z', reviewedAt: null, closed: 0, commented: 0 };
  const now = Date.parse('2026-12-10T00:00:00Z');
  it('submitted shows the days from starting work to submitting', () => {
    expect(trainStates(base, 4, now).submitted.sub).toBe('round 1 (after 5 days)');
  });
  it('after the Admin asks for changes the file is monitored again: Rework, then re-submitted with the rework days', () => {
    const sentBack = trainStates({ ...base, status: 'REOPENED', commented: 3, lastReopenedAt: '2026-12-08T00:00:00Z' }, 4, now);
    expect([sentBack.working.title, sentBack.working.sub, sentBack.submitted.title, sentBack.submitted.sub, sentBack.approval.sub]).toEqual(['Rework', 'round 2 · asked 2 days ago', 'Not re-submitted', 'round 2 pending', '3 comments · round 1']);
    const again = trainStates({ ...base, round: 2, submittedAt: '2026-12-09T00:00:00Z', lastReopenedAt: '2026-12-08T00:00:00Z' }, 4, now);
    expect([again.working.title, again.working.sub, again.submitted.sub, again.approval.sub]).toEqual(['Rework done', 'round 2 · took 1 day', 'round 2 · 1 day of rework', 'round 2 · 0/4 closed · waiting 1 day']);
  });
});

describe('added Admin and vendor columns', () => {
  const admin = () => ({ id: basics.admin.id, role: 'ADMIN' }) as never;
  it('adds an Admin column, then a vendor column (vendors can write in it), and undo removes the last one added', async () => {
    const id = graph.master.id;
    // earlier tests in this file already added an Admin column: undo it first, which is also the undo check for a single column
    expect((await undoReviewColumn(db, admin(), id, { ip: null, userAgent: null } as never)).kind).toBe('admin');
    expect(await reviewColumnState(db, id)).toMatchObject({ admin: false, vendor: false, undo: null });
    await addReviewColumn(db, admin(), id, 'JSW comments dt 07-12-2026 and more', { ip: null, userAgent: null } as never);
    const cols1 = await db.select().from(s.masterColumns);
    const a = cols1.find((c) => !c.archivedAt && (c.options as { adminReview?: boolean })?.adminReview);
    expect(a?.width).toBeGreaterThanOrEqual(305); // wide enough for the whole header
    expect(await reviewColumnState(db, id)).toMatchObject({ admin: true, vendor: false, undo: 'admin' });
    await new Promise((r) => setTimeout(r, 15));
    await addReviewColumn(db, admin(), id, undefined, { ip: null, userAgent: null } as never, 'vendor');
    const v = (await db.select().from(s.masterColumns)).find((c) => (c.options as { vendorComment?: boolean })?.vendorComment);
    expect([v?.header, v?.owner]).toEqual(['Vendor comment dt: {{date}}', 'VENDOR']);
    expect(await reviewColumnState(db, id)).toMatchObject({ admin: true, vendor: true, undo: 'vendor' });
    expect((await undoReviewColumn(db, admin(), id, { ip: null, userAgent: null } as never)).kind).toBe('vendor');
    expect(await reviewColumnState(db, id)).toMatchObject({ admin: true, vendor: false, undo: 'admin' });
  });
});

describe('{{date}} in the added columns', () => {
  const meta = { ip: null, userAgent: null } as never;
  it('Admin column: the date of adding. Vendor column: empty until the vendor submits, then the submission date', async () => {
    const id = graph.master.id;
    const actor = { id: basics.admin.id, role: 'ADMIN' } as never;
    // start clean: remove columns added by earlier tests
    while ((await undoReviewColumn(db, actor, id, meta)).removed) { /* all gone */ }
    await addReviewColumn(db, actor, id, 'JSW comments dt: {{date}}', meta);
    await addReviewColumn(db, actor, id, 'Vendor comment dt: {{date}}', meta, 'vendor');
    const doc = await getSheetDocument(db, graph.sheet.id);
    const adminCol = doc.columns.find((c) => c.adminReview)!;
    expect(adminCol.header).toBe('JSW comments dt: {{date}}'); // the master keeps the template; each vendor's file shows the date of the Admin's review
    const vCol = doc.columns.find((c) => c.vendorComment)!;
    expect(vCol.header).toBe('Vendor comment dt: {{date}}'); // the master keeps the template
    const wb = graph.workbooks[0]!;
    const [vs] = await db.select().from(s.vendorSheets).where(eq(s.vendorSheets.vendorWorkbookId, wb.id));
    const dated = async (columns: typeof doc.columns, rows: typeof doc.rows) => applyWorkDates((await loadVendorCopy(db, wb.id, graph.sheet.id)).dates, columns, rows);
    const before = await dated(doc.columns, doc.rows);
    expect(before.columns.find((c) => c.vendorComment)!.header).toBe('ABB comment dt:'); // not submitted yet: no date
    const row = doc.rows[0]!;
    await db.insert(s.vendorResponses).values({ vendorSheetId: vs!.id, masterSheetId: graph.sheet.id, masterRowId: row.id, masterColumnId: vCol.id, value: 'ok', updatedBy: basics.abbUser.id });
    await db.insert(s.submissions).values({ vendorWorkbookId: wb.id, roundNumber: 1, status: 'SUBMITTED', syncedVersion: 1, submittedBy: basics.abbUser.id, submittedAt: new Date(Date.now() + 60_000) });
    const withoutReview = await dated(doc.columns, doc.rows);
    expect(withoutReview.columns.find((c) => c.adminReview)!.header).toBe('JSW comments dt:'); // no approval / change request yet: no date
    await db.update(s.submissions).set({ reviewedAt: new Date(Date.now() + 90_000), reopenedAt: new Date(Date.now() + 90_000) }).where(eq(s.submissions.vendorWorkbookId, wb.id));
    const after = await dated(doc.columns, doc.rows);
    expect(after.columns.find((c) => c.adminReview)!.header).toMatch(/^JSW comments dt: \d{2}-\d{2}-\d{4} \d{2}:\d{2}$/); // the date of the Admin's decision
    // Touching the columns afterwards (shifting a column, restyling) must not make the dates disappear.
    await db.update(s.masterColumns).set({ updatedAt: new Date(Date.now() + 3_600_000) }).where(eq(s.masterColumns.sheetId, graph.sheet.id));
    const touched = await getSheetDocument(db, graph.sheet.id);
    const again = await dated(touched.columns, touched.rows);
    expect(again.columns.find((c) => c.adminReview)!.header).toMatch(/dt: \d{2}-\d{2}-\d{4} \d{2}:\d{2}$/);
    expect(again.columns.find((c) => c.vendorComment)!.header).toMatch(/dt: \d{2}-\d{2}-\d{4} \d{2}:\d{2}$/);
    // A column title that an older version saved as an answer is not work: it neither shows nor moves the date.
    await db.update(s.vendorResponses).set({ value: 'Vendor comment\ndt:', updatedAt: new Date(Date.now() + 7_200_000) }).where(eq(s.vendorResponses.masterColumnId, vCol.id));
    const echoed = await dated(touched.columns, touched.rows);
    expect(echoed.columns.find((c) => c.vendorComment)!.header).toMatch(/dt: \d{2}-\d{2}-\d{4} \d{2}:\d{2}$/);
    const vdoc = await getVendorSheetDocument(db, { id: basics.abbUser.id, email: basics.abbUser.email, displayName: 'x', role: 'VENDOR_MEMBER', vendor: { id: basics.abb.id } } as never, wb.id, graph.sheet.id);
    const vIdx = vdoc.columns.findIndex((c) => c.id === vCol.id);
    expect(vdoc.cells.some((c) => c.c === vIdx && typeof c.v === 'string' && c.v.includes('dt:'))).toBe(false);
    await db.update(s.vendorResponses).set({ value: 'ok' }).where(eq(s.vendorResponses.masterColumnId, vCol.id));
    // Text saved AFTER the only submission (a late edit) must not blank the date: it falls back to the first submission after the column was added.
    await db.update(s.vendorResponses).set({ updatedAt: new Date(Date.now() + 10_800_000) }).where(eq(s.vendorResponses.masterColumnId, vCol.id));
    const late = await dated(touched.columns, touched.rows);
    expect(late.columns.find((c) => c.vendorComment)!.header).toMatch(/dt: \d{2}-\d{2}-\d{4} \d{2}:\d{2}$/);
    await db.update(s.submissions).set({ reviewedAt: null, reopenedAt: null }).where(eq(s.submissions.vendorWorkbookId, wb.id)); // leave the data as the next test expects it
    expect(after.columns.find((c) => c.vendorComment)!.header).toMatch(/^ABB comment dt: \d{2}-\d{2}-\d{4} \d{2}:\d{2}$/);
  });
});

describe('comparison and Admin view of a vendor file', () => {
  const meta = { ip: null, userAgent: null } as never;
  it('compare shows the vendor comment column with the submission date; Admin view lists cells the vendor changed', async () => {
    const id = graph.master.id;
    const actor = { id: basics.admin.id, role: 'ADMIN' } as never;
    while ((await undoReviewColumn(db, actor, id, meta)).removed) { /* clean */ }
    await addReviewColumn(db, actor, id, 'JSW comments dt: {{date}}', meta);
    await addReviewColumn(db, actor, id, 'Vendor comment dt: {{date}}', meta, 'vendor');
    const doc = await getSheetDocument(db, graph.sheet.id);
    const vCol = doc.columns.find((c) => c.vendorComment)!;
    const wb = graph.workbooks[0]!;
    const [vs] = await db.select().from(s.vendorSheets).where(eq(s.vendorSheets.vendorWorkbookId, wb.id));
    const row = doc.rows[0]!;
    await db.insert(s.vendorResponses).values({ vendorSheetId: vs!.id, masterSheetId: graph.sheet.id, masterRowId: row.id, masterColumnId: vCol.id, value: 'we agree', updatedBy: basics.abbUser.id });
    await db.insert(s.cellChangeHistory).values({ scope: 'VENDOR', vendorWorkbookId: wb.id, masterWorkbookId: id, sheetId: graph.sheet.id, rowId: row.id, columnId: vCol.id, changedBy: basics.abbUser.id, changedByRole: 'VENDOR_ADMIN', oldValue: null, newValue: 'we agree' } as never);
    await db.insert(s.submissions).values({ vendorWorkbookId: wb.id, roundNumber: 5, status: 'SUBMITTED', syncedVersion: 1, submittedBy: basics.abbUser.id, submittedAt: new Date(Date.now() + 120_000) });
    const cmp = await compareWorkbook(db, id, {});
    const g = cmp.grid.find((x) => x.sheetId === graph.sheet.id)!;
    expect(g.comment?.columnId).toBe(vCol.id);
    expect(g.comment?.dates[0]).toMatch(/^\d{2}-\d{2}-\d{4} \d{2}:\d{2}$/);
    expect(g.rows.find((r) => r.rowId === row.id)?.comments?.[0]).toBe('we agree');
    const adminDoc = await getAdminVendorSheetDocument(db, wb.id, graph.sheet.id);
    const ci = adminDoc.columns.findIndex((c) => c.id === vCol.id);
    expect(adminDoc.edited).toContainEqual({ r: 0, c: ci });
  });
});

describe('days in each state of the train', () => {
  const base = { assignmentId: 'a', vendorWorkbookId: 'w', packageId: 'p', vendorId: 'v', vendorCode: 'V', vendorName: 'V', assignmentStatus: 'ACTIVE', toEmail: null, ccEmails: [], userEmails: [], status: 'NOT_STARTED', answered: 0, lastActivityAt: null, assignedAt: '2026-12-01T00:00:00Z', firstActivityAt: null, lastReviewAt: null, lastReopenedAt: null, round: 0, submittedAt: null, reviewedAt: null, closed: 0, commented: 0 };
  const now = Date.parse('2026-12-08T12:00:00Z');
  it('counts from the day a state began, not from the latest change; existing text is kept', () => {
    const w = trainStates({ ...base, answered: 3, status: 'IN_PROGRESS', firstActivityAt: '2026-12-03T10:00:00Z', lastActivityAt: '2026-12-08T09:00:00Z' }, 0, now);
    expect(w.working.since).toBe('5 days in state'); // started 3 Dec, changed again today: still counted from 3 Dec
    expect(w.working.sub).toBe('3 answers saved (after 2 days)'); // the existing line is unchanged
    expect(trainStates(base, 0, now).working.since).toBe('7 days in state'); // not working since it was allotted
    const sent = trainStates({ ...base, answered: 2, status: 'SUBMITTED', round: 1, firstActivityAt: '2026-12-02T00:00:00Z', submittedAt: '2026-12-07T12:00:00Z' }, 4, now);
    expect([sent.submitted.since, sent.approval.since, sent.working.since]).toEqual(['1 day in state', '1 day in state', '1 day in state']);
    expect(trainStates({ ...base, answered: 2, status: 'SUBMITTED', round: 1, submittedAt: '2026-12-08T09:00:00Z' }, 4, now).approval.since).toBe('since today');
  });

  it('the database counts "Point closed" and comments the same way the page rules do (case, spaces, empty text)', async () => {
    const cases = ['Point closed', ' POINT CLOSED ', '\tpoint closed\n', 'Point  closed', 'Noted', '', '   '];
    for (const v of cases) {
      const norm = ((await db.execute(sql`select lower(regexp_replace(${v}::text, '^[[:space:]]+|[[:space:]]+$', '', 'g')) as norm`)) as unknown as { rows: { norm: string }[] }).rows[0]!.norm;
      expect(norm === 'point closed', JSON.stringify(v)).toBe(isPointClosed(v));
      expect(norm !== '', JSON.stringify(v)).toBe(v.trim() !== '');
    }
  });
});

