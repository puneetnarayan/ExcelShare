import { describe, expect, it } from 'vitest';
import { axisMap, sheetsRead, shiftFormula, type SheetMap } from '../shared/formula-shift.js';
import { addToDocument } from '../shared/vendor-removals.js';

const same = axisMap(['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'c', 'd', 'e']);
/** Row 3 inserted (new x after b), column B removed. */
const map: SheetMap = { rows: axisMap(['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'x', 'c', 'd', 'e']), cols: axisMap(['a', 'b', 'c', 'd', 'e'], ['a', 'c', 'd', 'e']) };
const own = (f: string) => shiftFormula(f, (s) => (s === null ? map : undefined));

describe('shiftFormula', () => {
  it('moves references, keeps $ signs, and handles ranges and whole rows / columns', () => {
    expect(own('=A3*$C$3')).toBe('=A4*$B$4');
    expect(own('=SUM(A1:C5)')).toBe('=SUM(A1:B6)');
    expect(own('=SUM(B1:C5)')).toBe('=SUM(B1:B6)'); // the range starts at the first column that is left
    expect(own('=SUM(C:D)+SUM(3:4)')).toBe('=SUM(B:C)+SUM(4:5)');
    expect(own('=Z99')).toBe('=Y100'); // beyond the table: moves by the difference
  });
  it('returns null when a cell it needs is gone', () => {
    expect(own('=B2+1')).toBeNull();
    expect(own('=SUM(B1:B5)')).toBeNull();
  });
  it('leaves texts, function names, names and other worksheets alone', () => {
    expect(own('="A3 is"&A3&LOG10(C3)')).toBe('="A3 is"&A4&LOG10(B4)');
    expect(own("='Price list'!A3+Sheet2!C3+A3")).toBe("='Price list'!A3+Sheet2!C3+A4");
    expect(own('=RATE_A3+_A3')).toBe('=RATE_A3+_A3');
  });
  it('renames and moves references to another worksheet', () => {
    const f = (x: string) => shiftFormula(x, (s) => (s === 'Old name' ? { rows: map.rows, cols: same, name: "New's" } : undefined));
    expect(f("='Old name'!B3+B3")).toBe("='New''s'!B4+B3");
    expect(sheetsRead("='Old name'!B3+Two!A1+\"x!A1\"")).toEqual(['Old name', 'Two']);
  });
});

describe('addToDocument', () => {
  const col = (id: string) => ({ id, header: id, dataType: 'TEXT' as const, owner: 'VENDOR' as const, isRequired: false, visibleToVendors: true, width: 100, choices: [], defaultValue: null, currency: null, validation: null });
  const row = (id: string) => ({ id, height: null, vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false });
  const doc = { columns: [col('a'), col('b')], rows: [row('1'), row('2'), row('3')], cells: [{ r: 0, c: 0, v: 'h', s: 'head' }, { r: 1, c: 0, v: 'x', s: 'body' }, { r: 2, c: 1, v: 'y' }], config: { merges: [{ r1: 1, r2: 2, c1: 0, c2: 0 }], freezeRows: 1, freezeColumns: 1 } };
  it('puts new rows in place, grows a merge they fall in and takes the look of an ordinary row', () => {
    const out = addToDocument(doc, { columns: [], rows: [{ item: row('n'), afterId: '1', position: 1 }, { item: row('m'), afterId: '2', position: 3 }] });
    expect(out.rows.map((r) => r.id)).toEqual(['1', 'n', '2', 'm', '3']);
    expect(out.config).toMatchObject({ freezeRows: 1, freezeColumns: 1, merges: [{ r1: 2, r2: 4, c1: 0, c2: 0 }] });
    expect(out.cells.filter((c) => c.r === 1 || c.r === 3)).toEqual([{ r: 1, c: 0, v: null, s: 'body' }, { r: 3, c: 0, v: null, s: 'body' }]);
    expect(out.cells.find((c) => c.v === 'y')).toMatchObject({ r: 4, c: 1 });
  });
  it('uses the remembered position when the row it followed is no longer in the master', () => {
    expect(addToDocument(doc, { columns: [], rows: [{ item: row('n'), afterId: 'gone', position: 2 }] }).rows.map((r) => r.id)).toEqual(['1', '2', 'n', '3']);
  });
});
