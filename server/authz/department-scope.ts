import { eq } from 'drizzle-orm';
import { isSuperAdmin, type SessionUser } from '../../shared/schemas/auth.js';
import type { Database } from '../db/client.js';
import {
  masterColumns,
  masterRows,
  masterSheets,
  masterWorkbooks,
  procurementCategories,
  users,
  vendorAssignments,
  vendorMembers,
  vendors,
  vendorWorkbooks,
} from '../db/schema/index.js';
import { forbidden, notFound } from '../http/errors.js';

/**
 * Department scope of an administrator request.
 *  - A department administrator is always limited to their own department.
 *  - The super admin (no department) is limited to the department chosen in the switcher (header x-department-id),
 *    or sees every department when none is chosen.
 */
export const DEPARTMENT_HEADER = 'x-department-id';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function scopeDepartmentId(user: SessionUser, request: Request): string | null {
  if (user.role !== 'ADMIN') return null;
  if (user.department) return user.department.id;
  const h = request.headers.get(DEPARTMENT_HEADER);
  return h && UUID.test(h) ? h.toLowerCase() : null;
}

export type ResourceKind = 'vendor' | 'user' | 'category' | 'workbook' | 'vendorWorkbook' | 'assignment' | 'sheet' | 'column' | 'row';

const categoryDept = async (db: Database, categoryId: string | null | undefined) => {
  if (!categoryId) return undefined;
  const [c] = await db.select({ d: procurementCategories.departmentId }).from(procurementCategories).where(eq(procurementCategories.id, categoryId)).limit(1);
  return c?.d;
};
export const workbookDepartment = async (db: Database, workbookId: string): Promise<string | undefined> => {
  const [w] = await db.select({ c: masterWorkbooks.categoryId }).from(masterWorkbooks).where(eq(masterWorkbooks.id, workbookId)).limit(1);
  return categoryDept(db, w?.c);
};
const sheetDepartment = async (db: Database, sheetId: string) => {
  const [s] = await db.select({ w: masterSheets.masterWorkbookId }).from(masterSheets).where(eq(masterSheets.id, sheetId)).limit(1);
  return s ? workbookDepartment(db, s.w) : undefined;
};

/** The department a record belongs to; undefined when the record does not exist, null when it has none yet. */
export async function resourceDepartment(db: Database, kind: ResourceKind, id: string): Promise<string | null | undefined> {
  switch (kind) {
    case 'vendor': {
      const [v] = await db.select({ d: vendors.departmentId }).from(vendors).where(eq(vendors.id, id)).limit(1);
      return v ? v.d : undefined;
    }
    case 'user': {
      const [u] = await db.select({ d: users.departmentId, role: users.role }).from(users).where(eq(users.id, id)).limit(1);
      if (!u) return undefined;
      if (u.role === 'ADMIN') return u.d;
      const [v] = await db.select({ d: vendors.departmentId }).from(vendorMembers).innerJoin(vendors, eq(vendors.id, vendorMembers.vendorId)).where(eq(vendorMembers.userId, id)).limit(1);
      return v ? v.d : null;
    }
    case 'category':
      return categoryDept(db, id);
    case 'workbook':
      return workbookDepartment(db, id);
    case 'vendorWorkbook': {
      const [w] = await db.select({ m: vendorWorkbooks.masterWorkbookId }).from(vendorWorkbooks).where(eq(vendorWorkbooks.id, id)).limit(1);
      return w ? workbookDepartment(db, w.m) : undefined;
    }
    case 'assignment': {
      const [a] = await db.select({ m: vendorAssignments.masterWorkbookId }).from(vendorAssignments).where(eq(vendorAssignments.id, id)).limit(1);
      return a ? workbookDepartment(db, a.m) : undefined;
    }
    case 'sheet':
      return sheetDepartment(db, id);
    case 'column': {
      const [c] = await db.select({ s: masterColumns.sheetId }).from(masterColumns).where(eq(masterColumns.id, id)).limit(1);
      return c ? sheetDepartment(db, c.s) : undefined;
    }
    case 'row': {
      const [r] = await db.select({ s: masterRows.sheetId }).from(masterRows).where(eq(masterRows.id, id)).limit(1);
      return r ? sheetDepartment(db, r.s) : undefined;
    }
  }
}

/** A department administrator may only reach records of their own department (404 otherwise, so nothing leaks). */
export async function assertResourceInScope(db: Database, user: SessionUser, kind: ResourceKind, id: string): Promise<void> {
  if (user.role !== 'ADMIN' || isSuperAdmin(user)) return;
  const d = await resourceDepartment(db, kind, id);
  if (d === undefined) return; // missing: the handler answers 404 itself
  if (d !== user.department!.id) throw notFound();
}

export function requireSuperAdmin(user: SessionUser): void {
  if (!isSuperAdmin(user)) throw forbidden('Only the super administrator can do this.');
}
