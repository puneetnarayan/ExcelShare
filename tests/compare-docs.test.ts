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
        added: review ? [{ columnId: 'rev', kind: 'admin', header: 'Review', forVendors: null, dates: [''] }] : [],
        rows: [{ rowId: 'r1', reviews: [{ v: 'Please recheck', ver: 1 }], ...(review ? { added: [[{ v: 'Please recheck', ver: 1 }]] } : {}), frozen: ['Cable'], vendors: [[{ v: 'Price 10', header: 'Price', edited: true }]] }],
        truncated: false,
      },
    ],
    totals: { lines: 0, different: 0, partial: 0, same: 0, empty: 0 },
    truncated: false,
  }) as Comparison;

const vendorCellBg = (c: Comparison) => {
  // with an added column the block is [last answer, added column]: two columns
  const d = buildCompareDocs(c, c.grid[0]!.review ? 2 : 1, true).docs[0]!;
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

describe('compare view comment columns', () => {
  it('shows each vendor comment column with its own title and "dt:" date line below it', () => {
    const c = comparison(true);
    c.grid[0]!.added = [
      { columnId: 'vc', kind: 'vendor', header: 'Vendor comment dt: {{date}}', forVendors: null, dates: ['08-12-26 15:26'] },
      { columnId: 'rev', kind: 'admin', header: 'JSW comments dt 08-12-26 09:05', forVendors: null, dates: [''] },
    ];
    c.grid[0]!.rows[0]!.added = [[{ v: 'We agree', ver: 0 }], [{ v: 'Please recheck', ver: 1 }]];
    const d = buildCompareDocs(c, 3, true).docs[0]!;
    const text = (r: number, col: number) => d.cells.find((x) => x.r === r && x.c === col)?.v;
    // block = [last cell, vendor comment, Admin review] after the frozen column
    expect(text(1, 2)).toBe('Vendor comment\ndt: 08-12-26 15:26');
    expect(text(1, 3)).toBe('JSW comments\ndt: 08-12-26 09:05');
    expect(text(2, 2)).toBe('We agree');
  });
});

describe('compare view block width', () => {
  const withThree = () => {
    const c = comparison(true);
    c.grid[0]!.added = [
      { columnId: 'a1', kind: 'admin', header: 'Round 1 dt: {{date}}', forVendors: null, dates: ['01-01-2026 10:00'] },
      { columnId: 'a2', kind: 'admin', header: 'Round 2', forVendors: null, dates: [''] },
      { columnId: 'a3', kind: 'admin', header: 'Only for V9', forVendors: ['v9'], dates: [''] },
    ];
    c.grid[0]!.rows[0]!.added = [[{ v: 'one', ver: 1 }], [{ v: 'two', ver: 1 }], [null]];
    return c;
  };
  it('gives each vendor exactly n columns: its newest applicable added columns on the right, the last answers in the slots that are left', () => {
    const { docs, targets } = buildCompareDocs(withThree(), 3, true);
    const d = docs[0]!;
    const text = (r: number, col: number) => d.cells.find((x) => x.r === r && x.c === col)?.v;
    expect([text(2, 2), text(2, 3)]).toEqual(['one', 'two']);
    expect(text(1, 2)).toBe('Round 1\ndt: 01-01-2026 10:00');
    expect(d.columns).toHaveLength(4); // Item + 3; the column of another vendor and "Vendor reply" padding are not drawn
    expect(targets.size).toBe(2); // both applicable Admin columns can be written in
  });
  it('shows only the last n columns when n is smaller than the number of added columns', () => {
    const { docs } = buildCompareDocs(withThree(), 1, true);
    const d = docs[0]!;
    expect(d.columns).toHaveLength(2);
    expect(d.cells.find((x) => x.r === 2 && x.c === 1)?.v).toBe('two');
    expect(d.cells.some((x) => x.v === 'Vendor reply')).toBe(false);
  });
});

describe('paintReviewColumns centring (downloaded Excel)', () => {
  it('centres "Point closed" and the Config centred texts in an added column', async () => {
    const { paintReviewColumns } = await import('../src/live/compare-docs.js');
    const doc = {
      sheetId: 's', name: 'S', revision: 0,
      columns: [{ id: 'a', header: 'Item' }, { id: 'v', header: 'Vendor comment dt: x', vendorComment: true }],
      rows: [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }],
      cells: [{ r: 0, c: 1, v: 'Point closed' }, { r: 1, c: 1, v: 'Accepted for compliance' }, { r: 2, c: 1, v: 'free text' }],
      styles: {}, config: { merges: [], freezeRows: 0, freezeColumns: 0 },
    } as never;
    const out = paintReviewColumns(doc, undefined, ['noted', 'agreed', 'accepted for compliance']);
    const at = (r: number) => (out.styles as Record<string, { ht?: number }>)[out.cells.find((x) => x.r === r && x.c === 1)!.s!]!;
    expect(at(0).ht).toBe(2);
    expect(at(1).ht).toBe(2);
    expect(at(2).ht).toBeUndefined();
  });
});

describe('paintReviewColumns heading typed by hand', () => {
  it('puts "dt: date" back on its own line and keeps the heading look after the date was typed over', async () => {
    const { paintReviewColumns } = await import('../src/live/compare-docs.js');
    for (const typed of ['ABB commentdt: 12-11-2026 11:32', 'ABB comment\rdt: 12-11-2026 11:32', 'ABB comment\ndt: 12-11-2026 11:32']) {
      const doc = {
        sheetId: 's', name: 'S', revision: 0,
        columns: [{ id: 'a', header: 'Item' }, { id: 'v', header: 'Vendor comment dt: {{date}}', vendorComment: true }],
        rows: [{ id: 'r1' }, { id: 'r2' }],
        cells: [{ r: 0, c: 1, v: typed, s: 'old' }, { r: 1, c: 1, v: 'dt: not a heading' }],
        styles: { old: { bl: 0 } }, config: { merges: [], freezeRows: 1, freezeColumns: 0 },
      } as never;
      const out = paintReviewColumns(doc, undefined, []);
      const head = out.cells.find((x) => x.r === 0 && x.c === 1)!;
      expect(head.v).toBe('ABB comment\ndt: 12-11-2026 11:32');
      const st = (out.styles as Record<string, { bl?: number; ht?: number; bg?: { rgb: string } }>)[head.s!]!;
      expect(st.bl).toBe(1);
      expect(st.ht).toBe(2);
      expect(st.bg?.rgb).toBeTruthy();
      expect(out.cells.find((x) => x.r === 1 && x.c === 1)!.v).toBe('dt: not a heading');
    }
  });
});

describe('compare view editing', () => {
  it('lets the Admin edit the vendor answers, vendor comments and Admin comments (not the master content)', () => {
    const c = comparison(true);
    c.grid[0]!.added = [
      { columnId: 'vc', kind: 'vendor', header: 'Vendor comment dt: {{date}}', forVendors: null, dates: [''] },
      { columnId: 'rev', kind: 'admin', header: 'JSW comments dt: {{date}}', forVendors: null, dates: [''] },
    ];
    c.grid[0]!.rows[0]!.added = [[{ v: 'We agree', ver: 3 }], [{ v: 'Please recheck', ver: 1 }]];
    c.grid[0]!.rows[0]!.vendors = [[{ v: 'Price 10', header: 'Price', columnId: 'price', ver: 2, editable: true }, { v: 'Locked text', header: 'Spec', columnId: 'spec', ver: 0, editable: false }]];
    const { targets, docs } = buildCompareDocs(c, 4, true);
    const kinds = new Map([...targets].map(([k, t]) => [k, `${t.kind}:${t.columnId}:${t.ver}`]));
    // block = [Spec (locked), Price, vendor comment, Admin review] after the frozen column; the data row is row 2
    expect([...kinds.values()].sort()).toEqual(['admin:rev:1', 'answer:price:2', 'vendor:vc:3']);
    const spec = docs[0]!.cells.find((x) => x.v === 'Locked text')!;
    expect(targets.has(`s1|${spec.r}|${spec.c}`)).toBe(false); // master content is not editable here
    expect(targets.has('s1|2|0')).toBe(false); // the frozen identifier column
  });
});

