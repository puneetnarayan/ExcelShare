import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../shared/schemas/settings';
import { stampText } from '../shared/stamp';

describe('date stamp follows the Config settings', () => {
  const d = new Date('2026-12-09T04:30:07Z'); // 10:00:07 in India
  it('the default shows date and hh:mm only', () => {
    expect(DEFAULT_SETTINGS.showSeconds).toBe(false);
    expect(stampText(d, DEFAULT_SETTINGS)).toBe('09-12-2026 10:00');
  });
  it('shows seconds only when "show seconds" is ticked, and the date only when asked', () => {
    expect(stampText(d, { ...DEFAULT_SETTINGS, showSeconds: true })).toBe('09-12-2026 10:00:07');
    expect(stampText(d, { ...DEFAULT_SETTINGS, showSeconds: true, dateOnly: true })).toBe('09-12-2026');
  });
});
