import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { emailSchema } from '../../shared/schemas/auth.js';
import { createVendorSchema } from '../../shared/schemas/vendor.js';
import {
  MAX_IMPORT_ROWS_APPLY,
  type VendorDirectoryRow,
  type VendorImportIssue,
  type VendorImportRequest,
  type VendorImportResult,
  type VendorImportRow,
} from '../../shared/schemas/vendor-import.js';
import type { Database } from '../db/client.js';
import { departments, users, vendorMembers, vendors } from '../db/schema/index.js';
import { badRequest } from '../http/errors.js';
import { createAdminVendor, createVendorUser, type AuditMeta } from './admin.js';
import { resolveDepartmentForCreate } from './departments.js';

/** Every vendor of the department with each of its users on its own line; a vendor without users is one line. */
export async function exportVendorDirectory(db: Database, departmentId: string | null): Promise<VendorDirectoryRow[]> {
  const rows = await db
    .select({
      department: departments.name,
      code: vendors.code,
      name: vendors.name,
      legalName: vendors.legalName,
      contactEmail: vendors.contactEmail,
      phone: vendors.phone,
      notes: vendors.notes,
      status: vendors.status,
      userName: users.displayName,
      userEmail: users.email,
      userRole: users.role,
      userActive: users.isActive,
    })
    .from(vendors)
    .leftJoin(departments, eq(departments.id, vendors.departmentId))
    .leftJoin(vendorMembers, eq(vendorMembers.vendorId, vendors.id))
    .leftJoin(users, eq(users.id, vendorMembers.userId))
    .where(departmentId ? eq(vendors.departmentId, departmentId) : undefined)
    .orderBy(asc(departments.name), asc(vendors.code), asc(users.email));
  return rows.map((r) => ({
    department: r.department ?? '',
    code: r.code,
    name: r.name,
    legalName: r.legalName ?? '',
    contactEmail: r.contactEmail ?? '',
    phone: r.phone ?? '',
    notes: r.notes ?? '',
    status: r.status,
    userName: r.userName ?? '',
    userEmail: r.userEmail ?? '',
    userRole: r.userEmail ? (r.userRole ?? '') : '',
    userActive: r.userEmail ? (r.userActive ? 'Yes' : 'No') : '',
  }));
}

const clean = (v: string) => v.trim();
const ROLE_WORDS: Record<string, 'VENDOR_ADMIN' | 'VENDOR_MEMBER'> = {
  vendor_admin: 'VENDOR_ADMIN',
  'vendor admin': 'VENDOR_ADMIN',
  admin: 'VENDOR_ADMIN',
  administrator: 'VENDOR_ADMIN',
  vendor_member: 'VENDOR_MEMBER',
  'vendor member': 'VENDOR_MEMBER',
  member: 'VENDOR_MEMBER',
  '': 'VENDOR_MEMBER',
};

interface Group {
  code: string;
  firstRow: number;
  rows: VendorImportRow[];
}

/**
 * Creates the vendors (and their logins) that are in the sheet and not yet in the department. Existing vendors are never changed;
 * users are only added when their e-mail has no account yet. In a preview nothing is written. Never e-mails anyone.
 */
export async function importVendors(
  db: Database,
  req: VendorImportRequest,
  actor: SessionUser,
  meta: AuditMeta,
  departmentId: string | null,
): Promise<VendorImportResult> {
  const { dryRun, rows } = req;
  if (!dryRun && rows.length > MAX_IMPORT_ROWS_APPLY) throw badRequest(`Import at most ${MAX_IMPORT_ROWS_APPLY} rows per request`);
  const dept = await resolveDepartmentForCreate(db, departmentId);
  const result: VendorImportResult = { dryRun, vendorsCreated: 0, vendorsExisting: 0, usersCreated: 0, usersSkipped: 0, issues: [], logins: [] };
  const issue = (row: number, message: string) => result.issues.push({ row, message } satisfies VendorImportIssue);

  // Group the lines by vendor code (case-insensitive), keeping file order.
  const groups = new Map<string, Group>();
  for (const r of rows) {
    const code = clean(r.code).toUpperCase();
    if (!code && !clean(r.name) && !clean(r.userEmail)) continue; // blank line
    if (!code) {
      issue(r.row, 'Vendor code is missing');
      if (clean(r.userEmail)) result.usersSkipped++;
      continue;
    }
    const g = groups.get(code) ?? { code, firstRow: r.row, rows: [] };
    g.rows.push(r);
    groups.set(code, g);
  }
  if (groups.size === 0 && result.issues.length === 0) throw badRequest('The file has no vendor rows');

  const codes = [...groups.keys()];
  const existing = new Map(
    (
      await db
        .select({ id: vendors.id, code: vendors.code })
        .from(vendors)
        .where(and(eq(vendors.departmentId, dept), inArray(sql`upper(${vendors.code})`, codes)))
    ).map((v) => [v.code.toUpperCase(), v.id]),
  );
  const emails = [...new Set(rows.map((r) => clean(r.userEmail).toLowerCase()).filter(Boolean))];
  const taken = new Set(
    emails.length ? (await db.select({ email: users.email }).from(users).where(inArray(sql`lower(${users.email})`, emails))).map((u) => u.email.toLowerCase()) : [],
  );
  const seenEmail = new Set<string>();

  for (const g of groups.values()) {
    const pick = (f: 'name' | 'legalName' | 'contactEmail' | 'phone' | 'notes') => g.rows.map((r) => clean(r[f])).find(Boolean) ?? '';
    let vendorId = existing.get(g.code) ?? null;
    if (vendorId) {
      result.vendorsExisting++;
    } else {
      const parsed = createVendorSchema.safeParse({
        code: g.code,
        name: pick('name'),
        ...(pick('legalName') ? { legalName: pick('legalName') } : {}),
        ...(pick('contactEmail') ? { contactEmail: pick('contactEmail') } : {}),
        ...(pick('phone') ? { phone: pick('phone') } : {}),
        ...(pick('notes') ? { notes: pick('notes') } : {}),
      });
      if (!parsed.success) {
        const why = parsed.error.issues.map((i) => `${i.path.join('.') || 'vendor'}: ${i.message}`).join('; ');
        issue(g.firstRow, `Vendor ${g.code} not created (${why})`);
        result.usersSkipped += g.rows.filter((r) => clean(r.userEmail)).length;
        continue;
      }
      if (!dryRun) {
        try {
          vendorId = (await createAdminVendor(db, parsed.data, actor, meta, dept)).vendor.id;
        } catch (e) {
          issue(g.firstRow, `Vendor ${g.code} not created (${e instanceof Error ? e.message : 'error'})`);
          result.usersSkipped += g.rows.filter((r) => clean(r.userEmail)).length;
          continue;
        }
      }
      result.vendorsCreated++;
    }

    for (const r of g.rows) {
      const email = clean(r.userEmail).toLowerCase();
      if (!email) continue;
      const okEmail = emailSchema.safeParse(email);
      if (!okEmail.success) {
        issue(r.row, `User e-mail “${clean(r.userEmail)}” is not a valid address`);
        result.usersSkipped++;
        continue;
      }
      if (taken.has(email) || seenEmail.has(email)) {
        issue(r.row, `${email} already has an account (or is repeated in the file); skipped`);
        result.usersSkipped++;
        continue;
      }
      const role = ROLE_WORDS[clean(r.userRole).toLowerCase()];
      if (!role) {
        issue(r.row, `Unknown user role “${clean(r.userRole)}” (use Vendor admin or Vendor member)`);
        result.usersSkipped++;
        continue;
      }
      const displayName = clean(r.userName) || pick('name');
      if (displayName.length < 2) {
        issue(r.row, `User name for ${email} is too short`);
        result.usersSkipped++;
        continue;
      }
      seenEmail.add(email);
      if (!dryRun && vendorId) {
        try {
          const made = await createVendorUser(db, vendorId, { email, displayName, role }, actor, meta);
          result.logins.push({ vendorCode: g.code, email, displayName, password: made.temporaryPassword });
        } catch (e) {
          issue(r.row, `${email} not created (${e instanceof Error ? e.message : 'error'})`);
          result.usersSkipped++;
          continue;
        }
      }
      result.usersCreated++;
    }
  }
  result.issues.sort((a, b) => a.row - b.row);
  return result;
}
