/** Only "Point closed" (any case) is shown light green and centred in every worksheet. */
export const OK_BG = '#dcfce7';
export const isOkWord = (v: unknown): boolean => typeof v === 'string' && v.trim().toLowerCase() === 'point closed';
