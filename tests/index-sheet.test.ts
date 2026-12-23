import { describe, expect, it } from 'vitest';
import { buildIndexSheet, CHANGING_COMMAND, indexCells, indexTarget, INDEX_SHEET_ID } from '../src/live/sheet/index-sheet';

const entries = [
  { id: 'a', name: 'Technical', extra: false },
  { id: 'b', name: 'Vendor Offer', extra: true },
];

describe('Index worksheet', () => {
  it('lists number, name and type under a header row', () => {
    const c = indexCells(entries);
    expect(c[0]![1]!.v).toBe('Worksheet');
    expect(c[1]).toMatchObject({ 0: { v: 1 }, 1: { v: 'Technical' }, 2: { v: 'Master sheet' } });
    expect(c[2]![2]!.v).toBe('Extra sheet (added for this vendor)');
    expect(buildIndexSheet(entries).id).toBe(INDEX_SHEET_ID);
  });
  it('opens a worksheet only from a click on its name', () => {
    expect(indexTarget(entries, 2, 1)?.id).toBe('b');
    expect(indexTarget(entries, 0, 1)).toBeUndefined();
    expect(indexTarget(entries, 1, 0)).toBeUndefined();
    expect(indexTarget(entries, 9, 1)).toBeUndefined();
  });
  it('refuses commands that change a sheet but not selecting or switching', () => {
    for (const id of ['sheet.command.set-range-values', 'sheet.mutation.set-range-values', 'sheet.command.remove-sheet', 'sheet.command.set-worksheet-name', 'sheet.command.set-worksheet-order', 'sheet.command.paste']) expect(CHANGING_COMMAND.test(id), id).toBe(true);
    for (const id of ['sheet.operation.set-selections', 'sheet.command.set-worksheet-active', 'sheet.command.copy', 'sheet.command.set-scroll-relative']) expect(CHANGING_COMMAND.test(id), id).toBe(false);
  });
});
