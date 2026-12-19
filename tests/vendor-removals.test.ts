import { describe, expect, it } from 'vitest';
import { removeFromDocument } from '../shared/vendor-removals.js';

const doc = () => ({
  columns: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
  rows: [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }],
  cells: [
    { r: 0, c: 0, v: 'a1' }, { r: 0, c: 1, v: 'b1' }, { r: 1, c: 1, v: 'b2' }, { r: 1, c: 2, v: 'c2' }, { r: 2, c: 3, v: 'd3' },
  ],
  config: { merges: [{ r1: 0, r2: 0, c1: 0, c2: 2 }, { r1: 1, r2: 2, c1: 3, c2: 3 }], freezeRows: 2, freezeColumns: 2 },
  images: [{ id: 'i1', imageId: 'x', col: 2, row: 1, colOffset: 0, rowOffset: 0, width: 5, height: 5 }, { id: 'i2', imageId: 'x', col: 1, row: 0, colOffset: 0, rowOffset: 0, width: 5, height: 5 }, { id: 'i3', imageId: 'x', col: 9, row: 9, colOffset: 0, rowOffset: 0, width: 5, height: 5 }],
});

describe('removeFromDocument (Admin removes columns / rows from one vendor workbook)', () => {
  it('changes nothing when nothing is removed or the ids are unknown', () => {
    const d = doc();
    expect(removeFromDocument(d, new Set(), new Set())).toBe(d);
    expect(removeFromDocument(d, new Set(['zz']), new Set(['yy']))).toBe(d);
  });
  it('drops a column and moves everything after it left', () => {
    const out = removeFromDocument(doc(), new Set(['b']), new Set());
    expect(out.columns.map((c) => c.id)).toEqual(['a', 'c', 'd']);
    expect(out.cells.map((c) => `${c.r}|${c.c}|${(c as { v?: string }).v}`)).toEqual(['0|0|a1', '1|1|c2', '2|2|d3']);
    expect(out.config.freezeColumns).toBe(1);
    expect(out.config.merges[0]).toEqual({ r1: 0, r2: 0, c1: 0, c2: 1 }); // the merge shrinks
    expect(out.config.merges[1]).toEqual({ r1: 1, r2: 2, c1: 2, c2: 2 });
    expect(out.images!.map((i) => [i.id, i.col])).toEqual([['i1', 1], ['i3', 8]]); // the picture starting in the removed column goes
  });
  it('drops a row and moves everything below it up', () => {
    const out = removeFromDocument(doc(), new Set(), new Set(['r1']));
    expect(out.rows.map((r) => r.id)).toEqual(['r2', 'r3']);
    expect(out.cells.map((c) => `${c.r}|${c.c}`)).toEqual(['0|1', '0|2', '1|3']);
    expect(out.config.freezeRows).toBe(1);
    expect(out.config.merges).toEqual([{ r1: 0, r2: 1, c1: 3, c2: 3 }]); // the one-row merge disappears
  });
  it('drops a merge that is removed entirely and never leaves a 1x1 merge', () => {
    const out = removeFromDocument(doc(), new Set(['a', 'b']), new Set());
    expect(out.config.merges.some((m) => m.r1 === m.r2 && m.c1 === m.c2)).toBe(false);
  });
});
