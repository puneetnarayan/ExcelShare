import { describe, expect, it } from 'vitest';
import type { Comparison } from '../shared/schemas/comparison.js';
import { EDITED_BG, buildCompareDocs } from '../src/live/compare-docs.js';

const comparison = (review: boolean): Comparison =>
  ({
    master: { id: 'm', name: 'M', code: 'M', status: 'ACTIVE', categoryCode: 'C', categoryName: 'C' },
    sheets: [{ id: 's1', name: 'Sheet 1' }],
    assigned: [],
    vendors: [{ vendorWorkbookId: 'w1', vendorId: 'v1', vendorCode: 'V1', vendorName: 'Vendor 1', workbookCode: 'W', fileName: 'f.xlsx', status: 'SUBMITTED', submission: null, lastActivityAt: null, inputCells: 1, filledCells: 1, completionPct: 100, requiredCells: 0, requiredFilled: 0, pendingRequired: 0, rowsTotal: 1, rowsClosed: 0 }],
    lines: [],
    grid: [
      {
        sheetId: 's1',
        sheetName: 'Sheet 1',
        frozenHeaders: ['Item'],
        frozenFallback: false,
        review: review ? { columnId: 'rev', header: 'Review' } : null,
        rows: [{ rowId: 'r1', reviews: [{ v: 'Please recheck', ver: 1 }], frozen: ['Cable'], vendors: [[{ v: 'Price 10', header: 'Price', edited: true }]] }],
        truncated: false,
      },
    ],
    totals: { lines: 0, different: 0, partial: 0, same: 0, empty: 0 },
    truncated: false,
  }) as Comparison;

const vendorCellBg = (c: Comparison) => {
  const d = buildCompareDocs(c, 1, true).docs[0]!;
  const cell = d.cells.find((x) => x.r === (c.grid[0]!.review ? 3 : 1) && x.c === 1)!;
  return (d.styles[cell.s as string] as { bg?: { rgb: string } }).bg?.rgb;
};

describe('compare view colours', () => {
  it('keeps the vendor-edited cell coloured after the Admin added a review', () => {
    expect(vendorCellBg(comparison(true))).toBe(EDITED_BG);
  });
  it('colours the vendor-edited cell when there is no review column yet', () => {
    expect(vendorCellBg(comparison(false))).toBe(EDITED_BG);
  });
});

describe('compare view comment columns', () => {
  it('shows each vendor comment column with its own title and "dt:" date line below it', () => {
    const c = comparison(true);
    c.grid[0]!.comment = { columnId: 'vc', header: 'Vendor comment dt: {{date}}', dates: ['08-12-26 15:26'] };
    c.grid[0]!.review = { columnId: 'rev', header: 'JSW comments dt 08-12-26 09:05' };
    c.grid[0]!.rows[0]!.comments = ['We agree'];
    const d = buildCompareDocs(c, 1, true).docs[0]!;
    const text = (r: number, col: number) => d.cells.find((x) => x.r === r && x.c === col)?.v;
    // block = [last cell, vendor comment, Admin review] after the frozen column
    expect([text(1, 2), text(2, 2)]).toEqual(['Vendor comment', 'dt: 08-12-26 15:26']);
    expect([text(1, 3), text(2, 3)]).toEqual(['JSW comments', 'dt: 08-12-26 09:05']);
    expect(text(3, 2)).toBe('We agree');
  });
});
