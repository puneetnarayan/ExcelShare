/** Only "Point closed" is green in the comparison; vendor wording such as "Noted" stays light red until the Admin adds "Point closed". */
const norm = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

/** Green in the comparison (same wording as completes a row). */
export const isClosedText = (v: unknown): boolean => norm(v) === 'point closed';
/** The only wording that completes a row: "Point closed", written by the Admin. */
export const isPointClosed = (v: unknown): boolean => norm(v) === 'point closed';
