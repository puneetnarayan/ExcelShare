import { describe, expect, it } from 'vitest';
import { OK_TEXT, isOkShorthand, isOkWord } from '../shared/ok-words.js';

describe('")P" shorthand', () => {
  it('is recognised in any case, with spaces around it, and becomes the OK word', () => {
    for (const t of [')P', ')p', ' )P ']) expect(isOkShorthand(t)).toBe(true);
    for (const t of ['P', ')', ')PP', 'Point closed', null, 5]) expect(isOkShorthand(t)).toBe(false);
    expect(isOkWord(OK_TEXT)).toBe(true);
  });
});
