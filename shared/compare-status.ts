/** Last-cell wording that is shown green in the comparison. */
const GREEN = new Set(['point closed', 'noted', 'noted for compliance']);
const norm = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

/** Green in the comparison: "Point closed", "Noted" or "Noted for compliance". */
export const isClosedText = (v: unknown): boolean => GREEN.has(norm(v));
/** The only wording that completes a row: "Point closed", written by the Admin. */
export const isPointClosed = (v: unknown): boolean => norm(v) === 'point closed';
