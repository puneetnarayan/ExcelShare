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

import { stampText } from '../shared/stamp';
import { isPastel, withDefaults } from '../shared/schemas/settings';

describe('date stamps and settings', () => {
  const d = new Date('2026-12-08T09:56:07Z'); // 15:26:07 in India
  it('formats dd-mm-yyyy hh:mm:ss, optionally without seconds or date only', () => {
    expect(stampText(d)).toBe('08-12-2026 15:26:07');
    expect(stampText(d, { seconds: false })).toBe('08-12-2026 15:26');
    expect(stampText(d, { dateOnly: true })).toBe('08-12-2026');
  });
  it('accepts only light colours and falls back to the defaults', () => {
    expect(isPastel('#c7eef4')).toBe(true);
    expect(isPastel('#990000')).toBe(false);
    expect(isPastel('red')).toBe(false);
    expect(withDefaults({ vendorColour: '#000000', adminLabel: '  ' })).toMatchObject({ vendorColour: '#c7eef4', adminLabel: 'JSW comments' });
  });
});

import { isCenterText, parseCenterTexts, DEFAULT_SETTINGS } from '../shared/schemas/settings';
import { normaliseDocument } from '../src/live/sheet/adapter';

describe('centred texts', () => {
  it('parses a semi-colon list and matches the whole cell text, any case', () => {
    const words = parseCenterTexts(DEFAULT_SETTINGS.centerTexts);
    expect(words).toEqual(['noted', 'agreed', 'accepted', 'accepted for compliance']);
    expect(isCenterText(' NOTED ', words)).toBe(true);
    expect(isCenterText('Accepted for compliance', words)).toBe(true);
    expect(isCenterText('Not accepted', words)).toBe(false);
    expect(isCenterText('Noted by me', words)).toBe(false);
    expect(isCenterText('anything', [])).toBe(false);
  });
  it('centres matching cells when a sheet is opened', () => {
    const doc = { sheetId: 's', name: 'S', revision: 0, columns: [], rows: [], cells: [{ r: 0, c: 0, v: 'Agreed' }, { r: 0, c: 1, v: 'No' }], styles: {}, config: {} } as never;
    const out = normaliseDocument(doc, ['agreed']);
    const [a, b] = out.cells;
    expect((out.styles as Record<string, { ht?: number }>)[a!.s!]!.ht).toBe(2);
    expect(b!.s).toBeUndefined();
  });
});
