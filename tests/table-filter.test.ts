import { describe, expect, it } from 'vitest';
import { fieldText, filterRows, type FieldFilter } from '../src/lib/table-filter.js';

const rows = [{ a: 'Alpha', b: 1 }, { a: 'beta', b: 2 }, { a: '', b: 1 }];
const text = (h: string, r: (typeof rows)[number]) => String(r[h as 'a' | 'b']);
const f = (contains: string, off: string[] = []): FieldFilter => ({ contains, off: new Set(off) });

describe('filters in the column headings', () => {
  it('keeps rows that contain the text and drops unticked values; several columns work together', () => {
    expect(filterRows(rows, {}, text)).toEqual(rows);
    expect(filterRows(rows, { a: f('ALPH') }, text)).toEqual([rows[0]]);
    expect(filterRows(rows, { b: f('', ['1']) }, text)).toEqual([rows[1]]);
    expect(filterRows(rows, { a: f('', ['']), b: f('1') }, text)).toEqual([rows[0]]);
  });
  it('groups and filters a stored date by its day', () => {
    expect(fieldText('2026-12-26T09:10:00.000Z')).not.toContain('T');
    expect(fieldText(12)).toBe('12');
    expect(fieldText(null)).toBe('');
  });
});
