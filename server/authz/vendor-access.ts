import { eq } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { Database } from '../db/client.js';
import { vendorWorkbooks } from '../db/schema/index.js';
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

/** Loads a vendor workbook and verifies the caller may access it. */
export async function loadAccessibleVendorWorkbook(db: Database, user: SessionUser, vendorWorkbookId: string) {
  const [workbook] = await db.select().from(vendorWorkbooks).where(eq(vendorWorkbooks.id, vendorWorkbookId)).limit(1);
  if (!workbook) throw notFound();
  assertVendorAccess(user, workbook.vendorId);
  return workbook;
}
