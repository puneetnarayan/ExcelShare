import { describe, expect, it } from 'vitest';
import { setupRows } from '../src/live/setup-state.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const cat = (id: string, status = 'ACTIVE') => ({ id, code: id.toUpperCase(), name: id, status }) as any;
const wb = (id: string, categoryId: string, status: string) => ({ id, code: id, name: id, categoryId, status }) as any;
const link = (packageId: string, vendorId: string, status = 'ACTIVE') => ({ packageId, vendorId, status }) as any;

describe('setup guide: what a package still needs', () => {
  const rows = setupRows(
    [cat('done'), cat('assign'), cat('draft'), cat('empty'), cat('gone', 'ARCHIVED'), cat('two'), cat('onlyarchived')],
    [wb('w1', 'done', 'PUBLISHED'), wb('w2', 'assign', 'PUBLISHED'), wb('w3', 'draft', 'DRAFT'), wb('w4', 'two', 'PUBLISHED'), wb('w5', 'two', 'PUBLISHED'), wb('w6', 'onlyarchived', 'ARCHIVED')],
    { assignments: [link('w1', 'a'), link('w1', 'b'), link('w2', 'a', 'REVOKED'), link('w4', 'a')], users: [] },
  );
  it('lists what is missing first and leaves archived packages out', () => {
    expect(rows.map((r) => [r.id, r.next])).toEqual([['empty', 'upload'], ['onlyarchived', 'upload'], ['draft', 'publish'], ['assign', 'assign'], ['two', 'assign'], ['done', 'complete']]);
  });
  it('counts vendors once and not the removed ones', () => {
    expect(rows.find((r) => r.id === 'done')!.vendors).toBe(2);
    expect(rows.find((r) => r.id === 'assign')!.vendors).toBe(0);
  });
});
