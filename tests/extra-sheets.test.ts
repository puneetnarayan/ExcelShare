import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { namesAfterAdding, uniqueSheetName } from '../shared/sheet-names.js';
import { asExtraSheetDocument, blankSheetDocument, newSheetIndexes } from '../src/live/extra-sheet-document.js';

describe('windows over the page', () => {
  it('are never filtered by "Filter this page": a dropped file showed "4 of 4 ticked" with an empty list', () => {
    const src = readFileSync('src/live/PageFilter.tsx', 'utf8');
    expect(src).toContain(`[role="dialog"], [role="alertdialog"]`);
    expect(src).toContain('!tr.closest(WINDOWS)');
    for (const f of ['ExtraSheetsDialog.tsx', 'editor/ConfirmDialog.tsx']) expect(readFileSync(`src/live/${f}`, 'utf8')).toMatch(/role="(alert)?dialog"/);
  });
});

describe('extra worksheet helpers', () => {
  it('numbers a name that is already taken, ignoring letter case', () => {
    expect(uniqueSheetName('Price', ['Technical'])).toBe('Price');
    expect(uniqueSheetName('Price', ['price'])).toBe('Price (2)');
    expect(uniqueSheetName('Price', ['Price', 'Price (2)'])).toBe('Price (3)');
    expect(uniqueSheetName('  ', [])).toBe('Sheet');
    expect(uniqueSheetName('x'.repeat(120), []).length).toBe(100);
    expect(uniqueSheetName('x'.repeat(100), ['x'.repeat(100)])).toBe(`${'x'.repeat(96)} (2)`);
  });

  it('names the worksheets of a file dropped on a package: a taken name gets a number, also within the file', () => {
    expect(namesAfterAdding(['Prices', 'New', 'new', 'PRICES'], ['prices', 'Prices (2)'])).toEqual(['Prices (3)', 'New', 'new (2)', 'PRICES (4)']);
  });

  it('sends every column as a vendor column and unlocks every row', () => {
    const doc = asExtraSheetDocument({
      name: 'S',
      images: [],
      errors: [],
      stats: { rows: 1, columns: 1, cells: 1, formulas: 0, merges: 0, styledCells: 0, dropdowns: 0 },
      doc: {
        sheetId: 'x',
        name: 'S',
        revision: 0,
        columns: [{ id: 'c', header: '', dataType: 'TEXT', owner: 'MASTER', isRequired: true, visibleToVendors: false, width: 100, choices: [], defaultValue: null, currency: null, validation: null }],
        rows: [{ id: 'r', height: null, vendorEditable: false, isRequired: true, allowVendorDelete: true, isLocked: true, changedAt: null, changedKind: 'changed' }],
        cells: [{ r: 0, c: 0, v: 'a' }],
        styles: {},
        config: { merges: [], freezeRows: 0, freezeColumns: 0 },
      },
    } as never);
    expect(doc.columns[0]).toMatchObject({ owner: 'VENDOR', isRequired: false, visibleToVendors: true });
    expect(doc.rows[0]).toMatchObject({ isLocked: false, vendorEditable: null, isRequired: false, allowVendorDelete: false });
    expect(doc.baseRevision).toBe(0);
  });

  it('offers only the worksheets a vendor workbook does not have yet', () => {
    const file = ['Index', 'Prices', ' prices 2 ', 'New one'].map((name) => ({ name }));
    expect(newSheetIndexes(file, [{ name: 'PRICES' }, { name: 'Prices 2' }])).toEqual([3]);
    expect(newSheetIndexes(file, [])).toEqual([1, 2, 3]);
  });

  it('starts an added worksheet with empty rows and columns that are open for the vendor', () => {
    const d = blankSheetDocument(3, 4);
    expect([d.columns.length, d.rows.length]).toEqual([3, 4]);
    expect(d.columns.every((c) => c.owner === 'VENDOR') && d.rows.every((r) => !r.isLocked)).toBe(true);
  });
});
