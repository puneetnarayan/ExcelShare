import { and, eq } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { Database } from '../db/client.js';
import { vendorWorkbooks, vendorWorkbookUsers } from '../db/schema/index.js';
import { notFound } from '../http/errors.js';

/**
 * Cross-vendor isolation. ADMIN may access every vendor; vendor roles may only access
 * resources belonging to THEIR vendor. A violation yields 404 (not 403) so the existence
 * of other vendors' resources is not revealed.
 */
export function canAccessVendor(user: SessionUser, vendorId: string): boolean {
  if (user.role === 'ADMIN') return true;
  return user.vendor?.id === vendorId;
}

export function assertVendorAccess(user: SessionUser, vendorId: string): void {
  if (!canAccessVendor(user, vendorId)) throw notFound();
}

/**
 * Loads a vendor workbook and verifies the caller may access it. A vendor user needs BOTH their vendor AND to have been
 * allotted this very workbook (vendor_workbook_users); anyone else gets the same 404 as for a workbook that does not exist.
 */
export async function loadAccessibleVendorWorkbook(db: Database, user: SessionUser, vendorWorkbookId: string) {
  const [workbook] = await db.select().from(vendorWorkbooks).where(eq(vendorWorkbooks.id, vendorWorkbookId)).limit(1);
  if (!workbook) throw notFound();
  assertVendorAccess(user, workbook.vendorId);
  if (user.role !== 'ADMIN') {
    const [grant] = await db
      .select({ id: vendorWorkbookUsers.id })
      .from(vendorWorkbookUsers)
      .where(and(eq(vendorWorkbookUsers.vendorWorkbookId, workbook.id), eq(vendorWorkbookUsers.userId, user.id)))
      .limit(1);
    if (!grant) throw notFound();
  }
  return workbook;
}
