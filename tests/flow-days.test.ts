import { describe, expect, it } from 'vitest';
import { daysBetween, inStateText } from '../src/live/flow-model';

describe('days in state count calendar days', () => {
  it('yesterday evening is 1 day the next morning; the same calendar day is 0', () => {
    const evening = new Date(2026, 11, 9, 23, 0).toISOString();
    expect(daysBetween(evening, new Date(2026, 11, 10, 1, 0).getTime())).toBe(1);
    expect(inStateText(evening, new Date(2026, 11, 10, 1, 0).getTime())).toBe('1 day in state');
    expect(daysBetween(evening, new Date(2026, 11, 9, 23, 30).getTime())).toBe(0);
    expect(daysBetween(evening, new Date(2026, 11, 12, 8, 0).getTime())).toBe(3);
  });
});
