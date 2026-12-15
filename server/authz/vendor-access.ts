import { and, eq } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { Database } from '../db/client.js';
import { orUntilMigrated } from '../db/tolerant.js';
import { vendorAssignments, vendorWorkbooks, vendorWorkbookUsers } from '../db/schema/index.js';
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

/** Revoked / frozen state of one assignment. The frozen column arrives with migration 0013: until then nothing is frozen. */
export async function assignmentFlags(db: Database, assignmentId: string): Promise<{ revoked: boolean; frozen: boolean }> {
  const [row] = await orUntilMigrated(
    () => db.select({ status: vendorAssignments.status, frozenAt: vendorAssignments.frozenAt }).from(vendorAssignments).where(eq(vendorAssignments.id, assignmentId)).limit(1),
    async () => (await db.select({ status: vendorAssignments.status }).from(vendorAssignments).where(eq(vendorAssignments.id, assignmentId)).limit(1)).map((r) => ({ ...r, frozenAt: null as Date | null })),
  );
  return { revoked: row?.status === 'REVOKED', frozen: !!row?.frozenAt };
}

/** A vendor workbook as loaded for one caller; `frozen` is true when the Admin froze the allotment (view only for the vendor). */
export type AccessibleVendorWorkbook = typeof vendorWorkbooks.$inferSelect & { frozen: boolean };

/**
 * Loads a vendor workbook and verifies the caller may access it. A vendor user needs BOTH their vendor AND to have been
 * allotted this very workbook (vendor_workbook_users), and the allotment must not be revoked; anyone else gets the same 404 as
 * for a workbook that does not exist.
 */
export async function loadAccessibleVendorWorkbook(db: Database, user: SessionUser, vendorWorkbookId: string): Promise<AccessibleVendorWorkbook> {
  const [workbook] = await db.select().from(vendorWorkbooks).where(eq(vendorWorkbooks.id, vendorWorkbookId)).limit(1);
  if (!workbook) throw notFound();
  assertVendorAccess(user, workbook.vendorId);
  if (user.role === 'ADMIN') return { ...workbook, frozen: false };
  const [grant, flags] = await Promise.all([
    db
      .select({ id: vendorWorkbookUsers.id })
      .from(vendorWorkbookUsers)
      .where(and(eq(vendorWorkbookUsers.vendorWorkbookId, workbook.id), eq(vendorWorkbookUsers.userId, user.id)))
      .limit(1),
    assignmentFlags(db, workbook.assignmentId),
  ]);
  if (!grant[0] || flags.revoked) throw notFound();
  return { ...workbook, frozen: flags.frozen };
}
