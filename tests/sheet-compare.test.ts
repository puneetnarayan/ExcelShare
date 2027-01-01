import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildWorkbookXlsx } from '../src/lib/export/xlsx.js';
import { asSharedSheetDocument } from '../src/live/extra-sheet-document.js';
import { commentColumnsIn, compareSheets, replaceDocument, separateDocument, withoutComments, type StoredSheet } from '../src/live/sheet-compare.js';
import { parseWorkbook, type ImportedSheet } from '../src/live/sheet/xlsx-import.js';

type V = string | number | null;
const column = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), header: '', dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, width: 100, choices: [], defaultValue: null, currency: null, validation: null, ...over }) as StoredSheet['columns'][number];
const row = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), height: null, vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false, ...over }) as StoredSheet['rows'][number];
const cellsOf = (grid: V[][]) => grid.flatMap((r, ri) => r.flatMap((v, ci) => (v === null ? [] : [typeof v === 'string' && v.startsWith('=') ? { r: ri, c: ci, v: 1, f: v } : { r: ri, c: ci, v }])));
const stored = (grid: V[][], columns = grid[0]!.map(() => column())): StoredSheet => ({ columns, rows: grid.map(() => row()), cells: cellsOf(grid), styles: {}, config: { merges: [], freezeRows: 1, freezeColumns: 0 } });
const file = (grid: V[][], name = 'BOQ'): ImportedSheet => ({ name, images: [], errors: [], stats: { rows: grid.length, columns: grid[0]!.length, cells: 0, formulas: 0, merges: 0, styledCells: 0, dropdowns: 0 }, doc: { sheetId: 'x', name, revision: 0, ...stored(grid) } as never });

const HEAD = ['Sl.', 'Item', 'Qty', 'Unit'];
const ITEMS = ['UPS panel 60 kVA', 'Battery bank VRLA', 'Isolation transformer', 'Bypass stabiliser', 'Output distribution board', 'Cable tray'];
const boq = (items = ITEMS): V[][] => [[...HEAD], ...items.map((t, i) => [i + 1, t, 1, 'no'])];

describe('comparing a dropped worksheet with the existing one', () => {
  it('same rows: counts the cells that differ', () => {
    const g = boq();
    g[1]![1] = 'UPS panel 80 kVA';
    g[2]![2] = 2;
    expect(compareSheets(stored(boq()), file(g))).toMatchObject({ sameRows: true, sameColumns: true, cells: 2, changes: [] });
    expect(compareSheets(stored(boq()), file(boq()))).toMatchObject({ sameRows: true, cells: 0, keptRows: 7 });
  });

  it('finds added and deleted rows although the running number of every row below them changes', () => {
    const cmp = compareSheets(stored(boq()), file(boq(['UPS panel 60 kVA', 'Battery rack', 'Battery bank VRLA', 'Bypass stabiliser', 'Output distribution board', 'Cable tray', 'Commissioning spares'])));
    expect(cmp.sameRows).toBe(false);
    expect(cmp.changes.map((c) => [c.change, c.what, c.at, c.text])).toEqual([
      ['Added', 'row', 3, '2 | Battery rack | 1 | no'],
      ['Added', 'row', 8, '7 | Commissioning spares | 1 | no'],
      ['Deleted', 'row', 4, '3 | Isolation transformer | 1 | no'],
    ]);
    expect(cmp.rowPairs).toEqual([[0, 0], [1, 1], [2, 3], [4, 4], [5, 5], [6, 6]]);
    expect(cmp.keptRows).toBe(6);
  });

  it('a row with entirely other text counts as deleted and added, one row at the same number of rows', () => {
    const cmp = compareSheets(stored(boq()), file(boq(ITEMS.map((t) => (t === 'Bypass stabiliser' ? 'SNMP monitoring card' : t)))));
    expect(cmp.changes.map((c) => c.change)).toEqual(['Added', 'Deleted']);
  });

  it('an empty row that is filled in place is an edit; rows after the end are added; a moved row is named as moved', () => {
    const before = [...boq(), [null, null, null, null], ['Note', 'All prices ex works', null, null]] as V[][];
    const filled = before.map((r, i) => (i === 7 ? [null, 'Packing', 1, 'lot'] : r)) as V[][];
    expect(compareSheets(stored(before), file(filled))).toMatchObject({ sameRows: true, cells: 3 });
    expect(compareSheets(stored([...boq(), [null, null, null, null]]), file([...boq(), [7, 'Packing', 1, 'lot']]))).toMatchObject({ sameRows: false });
    const plain = [['Item'], ['Alpha'], ['Beta'], ['Gamma'], ['Delta']];
    const cmp = compareSheets(stored(plain), file([['Item'], ['Beta'], ['Gamma'], ['Delta'], ['Alpha']]));
    expect(cmp.changes).toEqual([{ change: 'Moved', what: 'row', at: 5, text: 'Alpha' }]);
    expect(cmp.keptRows).toBe(5);
  });

  it('columns: added, deleted and moved ones are reported, a changed heading is not', () => {
    const wider = boq().map((r, i) => [...r.slice(0, 2), i ? `IS ${i}` : 'Standard', ...r.slice(2)]);
    expect(compareSheets(stored(boq()), file(wider))).toMatchObject({ sameRows: true, sameColumns: false, changes: [{ change: 'Added', what: 'column', at: 3, text: 'Standard' }] });
    expect(compareSheets(stored(boq()), file(boq().map((r) => r.slice(0, 3))))).toMatchObject({ sameColumns: false, changes: [{ change: 'Deleted', what: 'column', at: 4, text: 'Unit' }] });
    const swapped = compareSheets(stored(boq()), file(boq().map(([a, b, c, d]) => [a!, b!, d!, c!])));
    expect(swapped.changes).toHaveLength(1);
    expect(swapped.changes[0]).toMatchObject({ change: 'Moved', what: 'column' });
    const renamed = boq();
    renamed[0]![2] = 'Quantity';
    expect(compareSheets(stored(boq()), file(renamed))).toMatchObject({ sameRows: true, sameColumns: true, cells: 1 });
  });

  it('a formula is the same when only its last result differs; the same number as text is no change', () => {
    const a = [['Item', 'Sum'], ['A', '=SUM(1,2)'], ['B', 5]] as V[][];
    const f = file([['Item', 'Sum'], ['A', '= sum(1, 2)'], ['B', '5']]);
    f.doc.cells.find((c) => c.f)!.v = 99;
    expect(compareSheets(stored(a), f)).toMatchObject({ sameRows: true, cells: 0 });
    expect(replaceDocument(stored(a), f).cells).toEqual([]);
  });

  it('copes with thousands of rows in a moment', () => {
    const big = (skip: number) => [HEAD, ...Array.from({ length: 4000 }, (_, i) => `Part ${i % 97} type ${i}`).filter((_, i) => i !== skip).map((t, i) => [i + 1, t, i % 7, 'no'])] as V[][];
    const start = Date.now();
    const cmp = compareSheets(stored(big(-1)), file(big(1999)));
    expect(cmp.changes).toEqual([{ change: 'Deleted', what: 'row', at: 2001, text: '2000 | Part 59 type 1999 | 4 | no' }]);
    expect(Date.now() - start).toBeLessThan(5000);
  });
});

describe('comment columns', () => {
  const withComments = (): StoredSheet => {
    const s = stored(boq().map((r) => [...r, null, null]), [...HEAD.map(() => column()), column({ header: 'Vendor comment dt: {{date}}', owner: 'VENDOR', vendorComment: true }), column({ header: 'JSW comments dt: {{date}}', adminReview: true })]);
    s.columns.push(column()); // an empty own column behind them
    s.config.merges = [{ r1: 2, r2: 3, c1: 4, c2: 4 }];
    return s;
  };

  it('in the file are recognised by their heading and left out', () => {
    const g = boq().map((r, i) => [...r.slice(0, 2), i ? 'ok' : 'Schneider comment\ndt: 04-11-2026', ...r.slice(2), i ? 'noted' : 'JSW remarks\ndt:']);
    expect(commentColumnsIn(file(g).doc, ['JSW remarks'])).toEqual([2, 5]);
    expect(commentColumnsIn(file([['Order dt: 5', 'Comments']]).doc, ['JSW comments'])).toEqual([]);
    const f = file(g);
    f.doc.cells.push({ r: 7, c: 3, v: 6, f: '=SUM(D2:D7)' });
    f.doc.config.merges = [{ r1: 1, r2: 1, c1: 1, c2: 3 }, { r1: 1, r2: 1, c1: 2, c2: 2 }];
    const { sheet, left } = withoutComments(f, ['JSW remarks']);
    expect(left).toBe(2);
    expect(sheet.doc.columns).toHaveLength(4);
    expect(sheet.doc.cells.find((c) => c.f)).toMatchObject({ c: 2, f: '=SUM(C2:C7)' });
    expect(sheet.doc.config.merges).toEqual([{ r1: 1, r2: 1, c1: 1, c2: 2 }]);
  });

  it('stay as they are on Replace: ids, settings and their merged cells; only changed own cells are sent', () => {
    const old = withComments();
    old.columns[2] = column({ owner: 'VENDOR', width: 222 });
    old.cells.find((c) => c.r === 1 && c.c === 1)!.p = { visible: false };
    old.cells.push({ r: 3, c: 4, v: 'drawn by the app' });
    const g = boq();
    g[1]![1] = 'UPS panel 80 kVA';
    g[4]![3] = null;
    const f = file(g.map((r) => [...r, null]));
    f.doc.config.merges = [{ r1: 5, r2: 5, c1: 2, c2: 4 }];
    const d = replaceDocument(old, f);
    expect(d.columns).toBe(old.columns);
    expect(d.rows).toBe(old.rows);
    expect(d.cells).toEqual([{ r: 1, c: 1, v: 'UPS panel 80 kVA', p: { visible: false } }, { r: 4, c: 3, v: null }]);
    expect(d.cellsChanged).toBe(2);
    // The merge of the file ends where the comment columns begin; the merge inside the comment column is kept.
    expect(d.config.merges).toEqual([{ r1: 5, r2: 5, c1: 2, c2: 3 }, { r1: 2, r2: 3, c1: 4, c2: 4 }]);
  });

  it('takes the colours of the file and keeps those that are the same', () => {
    const old = stored([['A', 'B']]);
    old.styles = { s1: { bg: { rgb: '#fff' }, bl: 1 } };
    old.cells[0]!.s = 's1';
    const f = file([['A', 'B']]);
    f.doc.styles = { z: { bl: 1, bg: { rgb: '#fff' } }, y: { bg: { rgb: '#0f0' } } } as never;
    f.doc.cells[0]!.s = 'z';
    f.doc.cells[1]!.s = 'y';
    const d = replaceDocument(old, f);
    expect(d.cells).toEqual([{ r: 0, c: 1, v: 'B', s: 'n1' }]);
    expect(d).toMatchObject({ styles: { n1: { bg: { rgb: '#0f0' } } }, cellsChanged: 0, looksChanged: true });
  });

  it('a separate worksheet keeps what is hidden, locked or open for vendors', () => {
    const old = stored(boq(), [column(), column({ visibleToVendors: false }), column({ owner: 'VENDOR' }), column()]);
    old.rows[3] = row({ isLocked: true });
    old.cells.find((c) => c.r === 2 && c.c === 3)!.p = { visible: false };
    const f = file(boq(['New first item', ...ITEMS]).map((r) => [...r, 'x']));
    const d = separateDocument(asSharedSheetDocument(f), old, compareSheets(old, f));
    expect(d.columns.map((c) => [c.visibleToVendors, c.owner])).toEqual([[true, 'MASTER'], [false, 'MASTER'], [true, 'VENDOR'], [true, 'MASTER'], [true, 'MASTER']]);
    expect(d.columns.map((c) => c.id)).toEqual(f.doc.columns.map((c) => c.id));
    expect(d.rows.map((r) => r.isLocked).indexOf(true)).toBe(4);
    expect(d.cells.filter((c) => c.p)).toMatchObject([{ r: 3, c: 3, p: { visible: false } }]);
  });

  it('a file downloaded from the app and dropped again has no difference in its text', async () => {
    const old = withComments();
    old.cells.push({ r: 6, c: 2, v: 6, f: '=SUM(C2:C6)' });
    old.cells = old.cells.filter((c, i, l) => l.findLastIndex((x) => x.r === c.r && x.c === c.c) === i);
    const sheet = { ...old, name: 'BOQ', cells: [...old.cells, { r: 0, c: 4, v: 'ABB comment\ndt: 04-11-2026 10:00' }, { r: 1, c: 4, v: 'We offer 80' }, { r: 0, c: 5, v: 'JSW comments\ndt:' }] };
    const buf = await buildWorkbookXlsx({ info: { title: 'x', facts: [] }, sheets: [sheet as never] }, { infoSheet: false });
    const back = (await parseWorkbook(buf, 'x.xlsx')).sheets[0]!;
    const { sheet: own, left } = withoutComments(back, ['JSW comments', 'Vendor comment']);
    expect(left).toBe(2);
    expect(compareSheets(old, own)).toMatchObject({ sameRows: true, sameColumns: true, cells: 0 });
  });
});
