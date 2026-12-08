import { describe, expect, it } from 'vitest';
import { compareValues } from '../src/lib/use-sort';

describe('compareValues', () => {
  it('sorts numbers numerically and text naturally, case-blind', () => {
    expect([10, 9, 100].sort(compareValues)).toEqual([9, 10, 100]);
    expect(['b2', 'B10', 'a1'].sort(compareValues)).toEqual(['a1', 'b2', 'B10']);
  });
  it('puts empty values last', () => {
    expect([null, 'a', undefined, ''].sort(compareValues).slice(0, 1)).toEqual(['a']);
  });
});
