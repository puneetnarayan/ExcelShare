import { z } from 'zod';

/** The "No department" department: holds what was kept when its department was deleted. Made on first use, hidden while it is empty. */
export const NO_DEPARTMENT_CODE = 'NO_DEPARTMENT';
export const NO_DEPARTMENT_NAME = 'No department';

/** keep: only the department goes, its packages, workbooks and vendors stay without one. all: everything goes to Archived. */
export const deleteDepartmentSchema = z.object({ mode: z.enum(['keep', 'all']) });
export type DeleteDepartmentInput = z.infer<typeof deleteDepartmentSchema>;

const ids = z.array(z.string().uuid()).max(5000);
export const moveOrphansSchema = z
  .object({ departmentId: z.string().uuid(), packageIds: ids, vendorIds: ids, adminIds: ids })
  .refine((v) => v.packageIds.length + v.vendorIds.length + v.adminIds.length > 0, 'Nothing was chosen');
export type MoveOrphansInput = z.infer<typeof moveOrphansSchema>;

export interface OrphanPackage {
  id: string;
  code: string;
  name: string;
  workbookCount: number;
  /** Vendors the package is assigned to. */
  vendorIds: string[];
}
export interface Orphans {
  packages: OrphanPackage[];
  vendors: { id: string; code: string; name: string }[];
  admins: { id: string; email: string; name: string }[];
}
export interface Renamed {
  from: string;
  to: string;
}
export interface DeleteDepartmentResult {
  mode: DeleteDepartmentInput['mode'];
  packages: number;
  workbooks: number;
  vendors: number;
  admins: number;
  /** Codes that were already taken and got a number, e.g. ABB became ABB_2. */
  renamed: Renamed[];
}
export interface MoveOrphansResult {
  packages: number;
  vendors: number;
  admins: number;
  renamed: Renamed[];
}

/**
 * A vendor belongs to one department, so packages that share a vendor can only move together: adds the vendors of the chosen
 * packages, the other packages of those vendors, and so on.
 */
export function withLinked(packages: Pick<OrphanPackage, 'id' | 'vendorIds'>[], packageIds: Iterable<string>, vendorIds: Iterable<string>): { packageIds: Set<string>; vendorIds: Set<string> } {
  const p = new Set(packageIds);
  const v = new Set(vendorIds);
  for (let grown = true; grown; ) {
    grown = false;
    for (const pkg of packages) {
      const linked = p.has(pkg.id) || pkg.vendorIds.some((id) => v.has(id));
      if (!linked) continue;
      const before = p.size + v.size;
      p.add(pkg.id);
      pkg.vendorIds.forEach((id) => v.add(id));
      if (p.size + v.size > before) grown = true;
    }
  }
  return { packageIds: p, vendorIds: v };
}

/** A code nobody in `taken` (lower case) uses yet: ABB, else ABB_2, ABB_3 ... (32 characters at most). */
export function freeCode(code: string, taken: Set<string>): string {
  let out = code;
  for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${code.slice(0, 32 - `_${n}`.length)}_${n}`;
  taken.add(out.toLowerCase());
  return out;
}
