/**
 * The title of an added Admin / vendor column ("Vendor comment" + "dt: date" on a second line) is drawn into the first row of the column.
 * Older versions let that drawn title be saved as if it were an answer; such a stored value is never real content.
 */
export const isHeadingEcho = (v: unknown): boolean => typeof v === 'string' && /^[^\n]{1,80}\ndt:([ \t][^\n]*)?$/.test(v.trim());
