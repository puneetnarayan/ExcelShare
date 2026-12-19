import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { baselineFromDocument, docToUniver, layoutNeeds, normaliseDocument, planSave, type LoadedDocument, type USheet } from '../src/live/sheet/adapter.js';
import { isoToSerial, serialToIso } from '../src/live/sheet/dates.js';
import { saveSheetDocumentSchema } from '../shared/sheet-document.js';

const col = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), header: 'H', dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, width: 120, choices: [], defaultValue: null, currency: null, validation: null, ...over });
const row = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), height: null, vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false, ...over });
const doc = (over: Partial<LoadedDocument> = {}): LoadedDocument =>
  ({
    sheetId: randomUUID(),
    name: 'S',
    revision: 3,
    columns: [col({ header: 'Item' }), col({ header: 'Price', dataType: 'NUMBER', owner: 'VENDOR' }), col({ header: 'Due', dataType: 'DATE' })],
    rows: [row(), row({ isLocked: true, height: 40 })],
    cells: [
      { r: 0, c: 0, v: 'Cable', s: 's1' },
      { r: 0, c: 1, v: 12.5, p: { vendorEditable: true } },
      { r: 1, c: 1, v: 3, f: '=B1*2' },
      { r: 0, c: 2, v: '2026-12-04' },
    ],
    styles: { s1: { bl: 1, bg: { rgb: '#ffe699' } } },
    config: { merges: [{ r1: 0, r2: 1, c1: 2, c2: 2 }], freezeRows: 1, freezeColumns: 0 },
    ...over,
  }) as unknown as LoadedDocument;

const load = (d: LoadedDocument) => {
  const { sheet, styles } = docToUniver(d, { padded: true, stylePrefix: 'a_' });
  return { sheet: structuredClone(sheet) as USheet, styles };
};

describe('document <-> Univer adapter', () => {
  it('produces a Univer sheet that carries ids, widths, merges, freeze and styles', () => {
    const d = doc();
    const { sheet, styles } = load(d);
    expect(sheet.columnData?.[1]?.custom?.id).toBe(d.columns[1]!.id);
    expect(sheet.columnData?.[1]?.w).toBe(120);
    expect(sheet.rowData?.[1]?.h).toBeUndefined(); // row heights always fit the content: a stored height is not applied
    expect(sheet.rowData?.[1]?.custom?.isLocked).toBe(true);
    expect(sheet.mergeData).toEqual([{ startRow: 0, endRow: 1, startColumn: 2, endColumn: 2 }]);
    expect(sheet.freeze).toMatchObject({ ySplit: 1, xSplit: 0 });
    expect(sheet.cellData?.[0]?.[0]).toMatchObject({ v: 'Cable', t: 1, s: 'a_s1' });
    expect(styles['a_s1']).toEqual({ bl: 1, bg: { rgb: '#ffe699' } });
    expect(sheet.cellData?.[1]?.[1]).toMatchObject({ v: 3, f: '=B1*2' });
    expect(sheet.cellData?.[0]?.[1]?.custom).toEqual({ p: { vendorEditable: true } });
    expect(sheet.rowCount).toBeGreaterThanOrEqual(100); // padded so the Admin can keep typing
    const vendor = docToUniver(d, { padded: false, stylePrefix: 'a_' }).sheet;
    expect(vendor.rowCount).toBe(2); // vendors cannot type outside the structure
    expect(vendor.columnCount).toBe(3);
  });

  it('reports no change for an untouched grid and produces a payload the server schema accepts', () => {
    const d = normaliseDocument(doc()); // as the editor does before it takes the baseline (stored row heights are dropped)
    const { sheet, styles } = load(d);
    const plan = planSave(sheet, styles, baselineFromDocument(d), d.revision);
    expect(plan.hasChanges).toBe(false);
    expect(plan.input.cells).toEqual([]);
    expect(saveSheetDocumentSchema.safeParse(plan.input).success).toBe(true);
  });

  it('posts only the cell that changed, with its dedupe’d style', () => {
    const d = doc();
    const { sheet, styles } = load(d);
    sheet.cellData![0]![0] = { v: 'Cable 4mm', t: 1, s: 'a_s1' };
    sheet.cellData![1] = { ...(sheet.cellData![1] ?? {}), 0: { v: 'Lamp', t: 1, s: { bl: 1, bg: { rgb: '#ffe699' } } } };
    const plan = planSave(sheet, styles, baselineFromDocument(d), d.revision);
    expect(plan.hasChanges).toBe(true);
    expect(plan.input.cells).toHaveLength(2);
    // identical inline and referenced styles collapse into one key
    expect(Object.keys(plan.input.styles)).toHaveLength(1);
    expect(plan.input.cells.every((c) => c.s === 's1')).toBe(true);
    expect(plan.input.baseRevision).toBe(3);
  });

  it('keeps cell content attached to its row id when rows are reordered', () => {
    const d = doc();
    const { sheet, styles } = load(d);
    // swap the two rows (what Univer does on a move): row metadata and cells move together
    const [r0, r1] = [sheet.rowData![0], sheet.rowData![1]];
    sheet.rowData![0] = r1;
    sheet.rowData![1] = r0;
    const [c0, c1] = [sheet.cellData![0], sheet.cellData![1]];
    sheet.cellData![0] = c1;
    sheet.cellData![1] = c0;
    const plan = planSave(sheet, styles, baselineFromDocument(d), d.revision);
    expect(plan.input.rows.map((r) => r.id)).toEqual([d.rows[1]!.id, d.rows[0]!.id]);
    expect(plan.input.cells).toEqual([]); // same content, only the order changed
    expect(plan.hasChanges).toBe(true);
  });

  it('asks for ids on new rows and columns, and ignores empty padding after the last used row', () => {
    const d = doc();
    const { sheet, styles } = load(d);
    expect(layoutNeeds(sheet)).toMatchObject({ rowsNeedingId: [], colsNeedingId: [], lastRow: 1 });
    sheet.cellData![5] = { 1: { v: 'new', t: 1 } };
    const need = layoutNeeds(sheet);
    expect(need.rowsNeedingId).toEqual([2, 3, 4, 5]);
    expect(need.lastRow).toBe(5);
    expect(() => planSave(sheet, styles, baselineFromDocument(d), 3)).toThrow(/ids/);
    // after stamping, the new rows are posted with their content
    for (const r of need.rowsNeedingId) sheet.rowData![r] = { custom: { id: randomUUID() } };
    const plan = planSave(sheet, styles, baselineFromDocument(d), 3);
    expect(plan.input.rows).toHaveLength(6);
    expect(plan.input.cells).toEqual([expect.objectContaining({ r: 5, c: 1, v: 'new' })]);
  });

  it('posts a cleared cell as empty and drops removed columns from the payload', () => {
    const d = doc();
    const { sheet, styles } = load(d);
    delete sheet.cellData![0]![0];
    const plan = planSave(sheet, styles, baselineFromDocument(d), 1);
    expect(plan.input.cells).toContainEqual({ r: 0, c: 0, v: null });
    // remove the date column the way Univer does: columns after it shift left
    delete sheet.columnData![2];
    delete sheet.cellData![0]![2];
    sheet.mergeData = [];
    const next = planSave(sheet, styles, baselineFromDocument(d), 1);
    expect(next.input.columns.map((c) => c.id)).toEqual([d.columns[0]!.id, d.columns[1]!.id]);
  });

  it('converts Excel date serials, booleans and rich text', () => {
    expect(isoToSerial('2026-12-04')).toBe(46_360);
    expect(serialToIso(46_360)).toBe('2026-12-04');
    expect(isoToSerial('2026-02-31')).toBeNull();
    const d = doc();
    const { sheet, styles } = load(d);
    // the DATE column became a real Excel date (serial + format) so the editor offers its date behaviour
    expect(sheet.cellData?.[0]?.[2]).toMatchObject({ v: 46_360, t: 2 });
    expect(styles['a___date']).toEqual({ n: { pattern: 'yyyy-mm-dd' } });
    sheet.cellData![0]![2] = { v: 46_361, t: 2, s: 'a___date' };
    sheet.cellData![1]![0] = { v: 1, t: 3 };
    sheet.cellData![1]![2] = { p: { body: { dataStream: 'Line one\r\nLine two\r\n' } } };
    const plan = planSave(sheet, styles, baselineFromDocument(d), 1);
    const byPos = (r: number, c: number) => plan.input.cells.find((x) => x.r === r && x.c === c);
    expect(byPos(0, 2)?.v).toBe('2026-12-05');
    expect(byPos(1, 0)?.v).toBe(true);
    expect(byPos(1, 2)?.v).toBe('Line one\nLine two');
  });

  it('survives a payload at the 60,000-cell limit without quadratic slowness', () => {
    const columns = Array.from({ length: 12 }, () => col());
    const rows = Array.from({ length: 5000 }, () => row());
    const cells = [] as LoadedDocument['cells'];
    for (let r = 0; r < rows.length; r++) for (let c = 0; c < columns.length; c++) cells.push({ r, c, v: r + c });
    const d = doc({ columns: columns as never, rows: rows as never, cells, config: { merges: [], freezeRows: 0, freezeColumns: 0 } });
    const t0 = Date.now();
    const { sheet, styles } = load(d);
    const loadMs = Date.now() - t0;
    sheet.cellData![4000]![5] = { v: 'changed', t: 1 };
    const t1 = Date.now();
    const plan = planSave(sheet, styles, baselineFromDocument(d), 1);
    const planMs = Date.now() - t1;
    expect(plan.input.cells).toHaveLength(1);
    console.log(`adapter on 60,000 cells: load ${loadMs} ms, diff ${planMs} ms`);
    expect(loadMs + planMs).toBeLessThan(5000);
  });
});

import { accessAt, listRuleSegments, ruleAt } from '../src/live/sheet/adapter.js';

describe('live-grid permission and dropdown helpers', () => {
  const build = () => {
    const d = doc({
      columns: [
        col({ header: 'Item', owner: 'MASTER' }),
        col({ header: 'Make', owner: 'VENDOR', dataType: 'SELECT', choices: ['ABB', 'Siemens'] }),
        col({ header: 'Hidden', visibleToVendors: false, owner: 'VENDOR' }),
      ] as never,
      rows: [row(), row({ isLocked: true }), row({ vendorEditable: true }), row()] as never,
      cells: [
        { r: 3, c: 1, v: null, p: { validation: { type: 'list', options: ['Only'] } } },
        { r: 0, c: 1, v: null, p: { vendorEditable: false } },
      ],
      config: { merges: [], freezeRows: 0, freezeColumns: 0 },
    });
    return load(d).sheet;
  };

  it('applies hidden > locked row > cell > row > column in that order', () => {
    const s = build();
    expect(accessAt(s, 0, 0).editable).toBe(false); // master column
    expect(accessAt(s, 0, 1).editable).toBe(false); // cell override says no
    expect(accessAt(s, 1, 1)).toMatchObject({ visible: true, editable: false }); // locked row
    expect(accessAt(s, 2, 0).editable).toBe(true); // row forced editable opens a master column
    expect(accessAt(s, 3, 1).editable).toBe(true); // vendor column
    expect(accessAt(s, 3, 2)).toEqual({ visible: false, editable: false, required: false }); // hidden column
    expect(accessAt(s, 40, 1).editable).toBe(false); // outside the structure
  });

  it('prefers a cell rule over the column dropdown and groups cells into minimal dropdown ranges', () => {
    const s = build();
    expect(ruleAt(s, 3, 1)).toEqual({ type: 'list', options: ['Only'] });
    expect(ruleAt(s, 2, 1)).toEqual({ type: 'list', options: ['ABB', 'Siemens'] });
    expect(listRuleSegments(s, 3, 2)).toEqual([
      { options: ['ABB', 'Siemens'], startRow: 0, endRow: 2, startColumn: 1, endColumn: 1 },
      { options: ['Only'], startRow: 3, endRow: 3, startColumn: 1, endColumn: 1 },
    ]);
  });
});

describe('every cell is Calibri 9', () => {
  it('overrides any font and size, including the frozen part', () => {
    const doc = {
      sheetId: 's', name: 'S', revision: 0, columns: [], rows: [],
      cells: [{ r: 0, c: 0, v: 'Title', s: 'a' }, { r: 5, c: 5, v: 'x', s: 'b' }],
      styles: { a: { ff: 'Arial', fs: 20 }, b: { fs: 14 } },
      config: { merges: [], freezeRows: 1, freezeColumns: 1 },
    } as unknown as LoadedDocument;
    const out = normaliseDocument(doc);
    for (const st of Object.values(out.styles)) expect(st).toMatchObject({ ff: 'Calibri', fs: 9 });
  });
});

describe('frozen part', () => {
  it('gets no colour of its own: the master styles are kept (only Calibri 9 is applied)', () => {
    const doc = {
      sheetId: 's', name: 'S', revision: 0, columns: [], rows: [],
      cells: [{ r: 0, c: 3, v: 'H', s: 'a' }, { r: 4, c: 4, v: 'x', s: 'a' }],
      styles: { a: { bg: { rgb: '#808000' }, cl: { rgb: '#999999' } } },
      config: { merges: [], freezeRows: 1, freezeColumns: 0 },
    } as unknown as LoadedDocument;
    const out = normaliseDocument(doc);
    expect(out.styles[out.cells[0]!.s!]).toMatchObject({ bg: { rgb: '#808000' }, cl: { rgb: '#999999' }, ff: 'Calibri', fs: 9 });
  });
});

describe('bold is for the header (frozen) rows only', () => {
  it('keeps bold in the frozen rows and drops it from the rows below', () => {
    const doc = {
      sheetId: 's', name: 'S', revision: 0, columns: [], rows: [],
      cells: [{ r: 0, c: 0, v: 'Head', s: 'a' }, { r: 1, c: 0, v: 'Head 2', s: 'a' }, { r: 2, c: 0, v: 'Body', s: 'a' }, { r: 3, c: 1, v: 'POINT closed', s: 'a' }],
      styles: { a: { bl: 1, cl: { rgb: '#123456' } } },
      config: { merges: [], freezeRows: 2, freezeColumns: 0 },
    } as unknown as LoadedDocument;
    const out = normaliseDocument(doc);
    const bl = (i: number) => (out.styles[out.cells[i]!.s!] as { bl?: number }).bl;
    expect(bl(0)).toBe(1);
    expect(bl(1)).toBe(1);
    expect(bl(2)).toBe(0);
    expect(bl(3)).toBe(0);
    expect(out.styles[out.cells[2]!.s!]).toMatchObject({ cl: { rgb: '#123456' } });
  });
});

describe('vendor workbook: formatting outside the table is not part of it', () => {
  it('a styled cell in the empty area does not stop the answers from being read', async () => {
    const { readSheet } = await import('../src/live/sheet/adapter.js');
    const sheet = {
      id: 's', name: 'S', rowCount: 100, columnCount: 30,
      rowData: { 0: { custom: { id: 'r0' } }, 1: { custom: { id: 'r1' } } },
      columnData: { 0: { custom: { id: 'c0' } }, 1: { custom: { id: 'c1' } } },
      cellData: { 1: { 1: { v: 'ok' } }, 40: { 10: { s: 'x' } } },
    } as never;
    expect(() => readSheet(sheet, { x: { bg: { rgb: '#ff0000' } } } as never)).toThrow(/without ids/);
    const out = readSheet(sheet, { x: { bg: { rgb: '#ff0000' } } } as never, undefined, true);
    expect(out.snapshot.rows).toHaveLength(2);
    expect(out.snapshot.columns).toHaveLength(2);
    expect(out.cells.map((c) => `${c.r}|${c.c}`)).toEqual(['1|1']);
  });
});
