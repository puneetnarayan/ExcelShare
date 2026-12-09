import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { users, vendorWorkbookUsers } from '../db/schema/index.js';

/**
 * Who a vendor-facing e-mail about one vendor workbook goes to: the people it was allotted to (active accounts only).
 * Only when nobody is allotted does it fall back to the vendor's contact e-mail, so a vendor with several users is never mailed as a whole.
 */
export async function workbookRecipients(db: Database, vendorWorkbookId: string, fallback: string | null): Promise<string[]> {
  const rows = await db
    .select({ email: users.email })
    .from(vendorWorkbookUsers)
    .innerJoin(users, eq(users.id, vendorWorkbookUsers.userId))
    .where(and(eq(vendorWorkbookUsers.vendorWorkbookId, vendorWorkbookId), eq(users.isActive, true)));
  const emails = [...new Set(rows.map((r) => r.email))];
  return emails.length ? emails : fallback ? [fallback] : [];
}
