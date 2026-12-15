import { z } from 'zod';

/** What Excel stores for a password-protected sheet. The password itself is never part of it. */
export interface ExcelProtection {
  algorithmName: 'SHA-512';
  saltValue: string;
  spinCount: number;
  hashValue: string;
}

export const EXCEL_PASSWORD_MAX = 64;
export const setExcelPasswordSchema = z.object({
  /** null removes the password. */
  password: z.string().min(1, 'Enter a password.').max(EXCEL_PASSWORD_MAX, `At most ${EXCEL_PASSWORD_MAX} characters.`).nullable(),
});
