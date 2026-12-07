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
  const cell = d.cells.find((x) => x.r === (c.grid[0]!.review ? 2 : 1) && x.c === 1)!;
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
