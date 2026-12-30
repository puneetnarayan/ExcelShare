import { randomInt } from 'node:crypto';

/*
 * Every new vendor workbook gets its own Excel password by itself. Kept apart from excel-password.ts, which is part of the
 * worksheet document code (see scripts/doc-format.ts).
 */

/** Letters and digits that cannot be mistaken for one another (no 0/O, 1/l/I). */
const CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const LENGTH = 10;

export const newExcelPassword = (): string => Array.from({ length: LENGTH }, () => CHARS[randomInt(CHARS.length)]).join('');
