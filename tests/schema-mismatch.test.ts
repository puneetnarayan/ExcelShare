import { describe, expect, it } from 'vitest';
import { isSchemaMismatch } from '../server/http/route.js';

describe('isSchemaMismatch', () => {
  it('recognises a missing column, also when wrapped by the ORM', () => {
    const inner = Object.assign(new Error('column "revision" of relation "master_sheets" does not exist'), { code: '42703' });
    expect(isSchemaMismatch(inner)).toBe(true);
    expect(isSchemaMismatch(new Error('Failed query: select ...', { cause: inner }))).toBe(true);
  });
  it('recognises a missing table by message', () => {
    expect(isSchemaMismatch(new Error('relation "master_sheets" does not exist'))).toBe(true);
  });
  it('does not hide ordinary failures', () => {
    expect(isSchemaMismatch(new Error('connection reset'))).toBe(false);
    expect(isSchemaMismatch(Object.assign(new Error('duplicate key'), { code: '23505' }))).toBe(false);
    expect(isSchemaMismatch(null)).toBe(false);
  });
});
