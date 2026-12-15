import { z } from 'zod';
import { emailSchema } from './auth.js';

/** The Admin e-mails a vendor workbook's Excel file (built in the browser, exactly as "Download excel for vendor") to chosen addresses. */
export const EMAIL_EXCEL_MAX_BYTES = 2_800_000;
export const emailExcelSchema = z.object({
  to: z.array(emailSchema).min(1, 'Enter at least one e-mail address.').max(10),
  fileName: z.string().min(1).max(200),
  /** The .xlsx file, base64. */
  content: z.string().min(1).max(Math.ceil((EMAIL_EXCEL_MAX_BYTES * 4) / 3) + 8),
});
export type EmailExcelInput = z.infer<typeof emailExcelSchema>;
