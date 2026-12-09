import { and, asc, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import type {
  AdminCategory,
  AdminDashboard,
  AdminUser,
  AdminVendor,
  CreateCategoryInput,
  CreateVendorUserInput,
  UpdateCategoryInput,
  UpdateUserInput,
  UpdateVendorInput,
  CreateVendorWithLoginInput,
} from '../../shared/schemas/admin.js';
import type { VendorWorkbookRow } from '../../shared/schemas/assignment.js';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { resolveDepartmentForCreate } from './departments.js';
import { hashPassword } from '../auth/password.js';
import { revokeAllUserSessions } from '../auth/session.js';
import { generateTemporaryPassword } from '../auth/temp-password.js';
import type { Database } from '../db/client.js';
import {
  activityLogs,
  masterWorkbooks,
  procurementCategories,
  users,
  vendorMembers,
  vendorWorkbooks,
  vendors,
} from '../db/schema/index.js';
import {
  assertTestCodeForChange,
  assertTestCodeForCreate,
  assertTestEmailForChange,
  assertTestEmailForCreate,
} from '../config/test-records.js';
import { badRequest, conflict, notFound } from '../http/errors.js';
import { listVendorWorkbooks, syncVendorWorkbookCodes } from './assignments.js';
import { recordActivity } from './audit.js';
import { isUniqueViolation } from './vendors.js';

export interface AuditMeta {
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string;
}


const audit = (db: Database, actor: SessionUser, meta: AuditMeta, entry: Parameters<typeof recordActivity>[1]) =>
  recordActivity(db, { actorUserId: actor.id, actorRole: actor.role, ...meta, ...entry });

/** LIKE wildcards in user input must match literally. */
const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

// ---------------------------------------------------------------- dashboard
export async function getDashboard(db: Database, departmentId: string | null = null): Promise<AdminDashboard> {
  const count = sql<number>`count(*)::int`;
  const inDept = departmentId ? { v: eq(vendors.departmentId, departmentId), c: eq(procurementCategories.departmentId, departmentId) } : null;
  const [[v], [u], [c], [w], recent] = await Promise.all([
    db
      .select({ total: count, active: sql<number>`count(*) filter (where ${vendors.status} = 'ACTIVE')::int` })
      .from(vendors)
      .where(inDept?.v),
    db
      .select({
        total: count,
        active: sql<number>`count(*) filter (where ${users.isActive})::int`,
        vendorUsers: sql<number>`count(*) filter (where ${users.role} <> 'ADMIN')::int`,
      })
      .from(users)
      .leftJoin(vendorMembers, eq(vendorMembers.userId, users.id))
      .leftJoin(vendors, eq(vendors.id, vendorMembers.vendorId))
      .where(departmentId ? or(eq(vendors.departmentId, departmentId), eq(users.departmentId, departmentId)) : undefined),
    db
      .select({ total: count, active: sql<number>`count(*) filter (where ${procurementCategories.status} = 'ACTIVE')::int` })
      .from(procurementCategories)
      .where(inDept?.c),
    db
      .select({ total: count })
      .from(masterWorkbooks)
      .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
      .where(inDept?.c),
    db
      .select({
        id: activityLogs.id,
        action: activityLogs.action,
        entityType: activityLogs.entityType,
        actor: users.displayName,
        createdAt: activityLogs.createdAt,
      })
      .from(activityLogs)
      .leftJoin(users, eq(users.id, activityLogs.actorUserId))
      .leftJoin(vendors, eq(vendors.id, activityLogs.vendorId))
      .leftJoin(masterWorkbooks, eq(masterWorkbooks.id, activityLogs.masterWorkbookId))
      .leftJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
      .where(departmentId ? or(eq(vendors.departmentId, departmentId), eq(procurementCategories.departmentId, departmentId), eq(users.departmentId, departmentId)) : undefined)
      .orderBy(desc(activityLogs.createdAt))
      .limit(10),
  ]);
  return {
    vendors: { total: v!.total, active: v!.active },
    users: { total: u!.total, active: u!.active, vendorUsers: u!.vendorUsers },
    categories: { total: c!.total, active: c!.active },
    masterWorkbooks: { total: w!.total },
    recentActivities: recent.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
  };
}

// ---------------------------------------------------------------- vendors
/** In Preview (shared live database) only TEST_ vendors may be changed. 404 first, so ids do not leak. */
async function assertVendorIsTestRecord(db: Database, id: string): Promise<void> {
  const [v] = await db.select({ code: vendors.code }).from(vendors).where(eq(vendors.id, id)).limit(1);
  if (!v) throw notFound('Vendor not found');
  assertTestCodeForChange(v.code, 'vendor');
}

const vendorColumns = {
  id: vendors.id,
  code: vendors.code,
  name: vendors.name,
  legalName: vendors.legalName,
  contactEmail: vendors.contactEmail,
  phone: vendors.phone,
  notes: vendors.notes,
  status: vendors.status,
  createdAt: vendors.createdAt,
  userCount: sql<number>`count(${users.id})::int`,
  activeUserCount: sql<number>`count(${users.id}) filter (where ${users.isActive})::int`,
  workbookCount: sql<number>`(select count(*)::int from vendor_workbooks vw where vw.vendor_id = ${vendors.id})`,
};

const toAdminVendor = (r: { createdAt: Date } & Omit<AdminVendor, 'createdAt'>): AdminVendor => ({
  ...r,
  createdAt: r.createdAt.toISOString(),
});

const vendorsWithCounts = (db: Database) =>
  db
    .select(vendorColumns)
    .from(vendors)
    .leftJoin(vendorMembers, eq(vendorMembers.vendorId, vendors.id))
    .leftJoin(users, eq(users.id, vendorMembers.userId))
    .groupBy(vendors.id);

export async function listAdminVendors(
  db: Database,
  filter: { q?: string | undefined; status?: AdminVendor['status'] | undefined },
  departmentId: string | null = null,
): Promise<AdminVendor[]> {
  const conditions = [];
  if (departmentId) conditions.push(eq(vendors.departmentId, departmentId));
  if (filter.status) conditions.push(eq(vendors.status, filter.status));
  if (filter.q) {
    const pattern = `%${escapeLike(filter.q)}%`;
    conditions.push(or(ilike(vendors.name, pattern), ilike(vendors.code, pattern), ilike(vendors.contactEmail, pattern)));
  }
  const rows = await vendorsWithCounts(db)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(vendors.name))
    .limit(500);
  const list = rows.map(toAdminVendor);
  if (list.length) {
    const wbs = await db
      .select({ id: vendorWorkbooks.id, code: vendorWorkbooks.code, status: vendorWorkbooks.status, vendorId: vendorWorkbooks.vendorId })
      .from(vendorWorkbooks)
      .where(inArray(vendorWorkbooks.vendorId, list.map((v) => v.id)))
      .orderBy(asc(vendorWorkbooks.code));
    for (const v of list) v.workbooks = wbs.filter((w) => w.vendorId === v.id).map(({ id, code, status }) => ({ id, code, status }));
  }
  return list;
}

export async function getAdminVendor(db: Database, id: string): Promise<{ vendor: AdminVendor; users: AdminUser[]; workbooks: VendorWorkbookRow[] }> {
  const [row] = await vendorsWithCounts(db).where(eq(vendors.id, id)).limit(1);
  if (!row) throw notFound('Vendor not found');
  return { vendor: toAdminVendor(row), users: await listVendorUsers(db, id), workbooks: await listVendorWorkbooks(db, id) };
}

export async function createAdminVendor(
  db: Database,
  input: CreateVendorWithLoginInput,
  actor: SessionUser,
  meta: AuditMeta,
  departmentId: string | null = null,
): Promise<{ vendor: AdminVendor; login?: { email: string; password: string } }> {
  assertTestCodeForCreate(input.code, 'vendor');
  const dept = await resolveDepartmentForCreate(db, departmentId);
  if (input.login) assertTestEmailForCreate(input.login.email);
  // Check everything first so a problem with the login never leaves a half-created vendor behind.
  const [dupCode] = await db.select({ id: vendors.id }).from(vendors).where(and(sql`lower(${vendors.code}) = lower(${input.code})`, eq(vendors.departmentId, dept))).limit(1);
  if (dupCode) throw conflict(`A vendor with code ${input.code} already exists in this department`);
  if (input.login) {
    const [dupUser] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = lower(${input.login.email})`).limit(1);
    if (dupUser) throw conflict('A user with this email already exists');
  }
  const password = input.login ? (input.login.password ?? generateTemporaryPassword()) : null;
  const passwordHash = password ? await hashPassword(password) : null;
  try {
    const { vendorId, userId } = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(vendors)
        .values({
          code: input.code,
          name: input.name,
          departmentId: dept,
          legalName: input.legalName ?? null,
          contactEmail: input.contactEmail ?? null,
          phone: input.phone ?? null,
          notes: input.notes ?? null,
          createdBy: actor.id,
        })
        .returning({ id: vendors.id });
      let userId: string | null = null;
      if (input.login && passwordHash) {
        const [u] = await tx
          .insert(users)
          .values({ email: input.login.email, passwordHash, displayName: input.login.displayName, role: 'VENDOR_ADMIN', mustChangePassword: true })
          .returning({ id: users.id });
        await tx.insert(vendorMembers).values({ vendorId: row!.id, userId: u!.id, createdBy: actor.id });
        userId = u!.id;
      }
      return { vendorId: row!.id, userId };
    });
    await audit(db, actor, meta, {
      action: 'vendor.created',
      entityType: 'vendor',
      entityId: vendorId,
      vendorId,
      metadata: { code: input.code, name: input.name },
    });
    if (userId && input.login) {
      await audit(db, actor, meta, { action: 'user.created', entityType: 'user', entityId: userId, vendorId, metadata: { role: 'VENDOR_ADMIN', email: input.login.email } });
    }
    return { vendor: (await getAdminVendor(db, vendorId)).vendor, ...(input.login && password ? { login: { email: input.login.email, password } } : {}) };
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('That vendor code or user email already exists');
    throw err;
  }
}

export async function updateAdminVendor(db: Database, id: string, input: UpdateVendorInput, actor: SessionUser, meta: AuditMeta) {
  await assertVendorIsTestRecord(db, id);
  const patch: Partial<typeof vendors.$inferInsert> = { updatedAt: new Date() };
  if (input.code !== undefined) {
    assertTestCodeForCreate(input.code, 'vendor');
    patch.code = input.code;
  }
  if (input.name !== undefined) patch.name = input.name;
  if (input.legalName !== undefined) patch.legalName = input.legalName;
  if (input.contactEmail !== undefined) patch.contactEmail = input.contactEmail;
  if (input.phone !== undefined) patch.phone = input.phone;
  if (input.notes !== undefined) patch.notes = input.notes;
  if (input.status !== undefined) {
    patch.status = input.status;
    patch.archivedAt = input.status === 'ARCHIVED' ? new Date() : null;
  }
  let row: { id: string; status: string } | undefined;
  try {
    [row] = await db.update(vendors).set(patch).where(eq(vendors.id, id)).returning({ id: vendors.id, status: vendors.status });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict(`A vendor with code ${input.code} already exists`);
    throw err;
  }
  if (!row) throw notFound('Vendor not found');
  if (input.code !== undefined) await syncVendorWorkbookCodes(db, { vendorId: id });
  await audit(db, actor, meta, {
    action: input.status !== undefined ? 'vendor.status_changed' : 'vendor.updated',
    entityType: 'vendor',
    entityId: id,
    vendorId: id,
    metadata: { fields: Object.keys(input), ...(input.status !== undefined ? { status: input.status } : {}) },
  });
  // A suspended/archived vendor's users cannot use their sessions (validateSession checks
  // vendor status on every request), so no explicit session revocation is needed here.
  return (await getAdminVendor(db, id)).vendor;
}

// ---------------------------------------------------------------- users
const userColumns = {
  id: users.id,
  email: users.email,
  displayName: users.displayName,
  role: users.role,
  isActive: users.isActive,
  mustChangePassword: users.mustChangePassword,
  lastLoginAt: users.lastLoginAt,
  createdAt: users.createdAt,
  vendorId: vendorMembers.vendorId,
};
type UserRow = {
  id: string;
  email: string;
  displayName: string;
  role: AdminUser['role'];
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  vendorId: string | null;
};
const toAdminUser = (r: UserRow): AdminUser => ({
  ...r,
  lastLoginAt: r.lastLoginAt?.toISOString() ?? null,
  createdAt: r.createdAt.toISOString(),
});

export async function listVendorUsers(db: Database, vendorId: string): Promise<AdminUser[]> {
  const rows = await db
    .select(userColumns)
    .from(vendorMembers)
    .innerJoin(users, eq(users.id, vendorMembers.userId))
    .where(eq(vendorMembers.vendorId, vendorId))
    .orderBy(asc(users.displayName));
  return rows.map(toAdminUser);
}

async function getVendorUser(db: Database, userId: string): Promise<AdminUser> {
  const [row] = await db
    .select(userColumns)
    .from(users)
    .leftJoin(vendorMembers, eq(vendorMembers.userId, users.id))
    .where(and(eq(users.id, userId), ne(users.role, 'ADMIN')))
    .limit(1);
  // Admin accounts are deliberately not manageable through these endpoints.
  if (!row) throw notFound('User not found');
  return toAdminUser(row);
}

/**
 * Creates a vendor user with a server-generated temporary password. The plaintext is
 * returned to the calling Admin exactly once and is never stored, logged or audited; only
 * its hash is persisted, and the account is forced to change it at first login.
 */
export async function createVendorUser(
  db: Database,
  vendorId: string,
  input: CreateVendorUserInput,
  actor: SessionUser,
  meta: AuditMeta,
): Promise<{ user: AdminUser; temporaryPassword: string }> {
  assertTestEmailForCreate(input.email);
  await assertVendorIsTestRecord(db, vendorId);
  const [vendor] = await db.select({ id: vendors.id, status: vendors.status }).from(vendors).where(eq(vendors.id, vendorId)).limit(1);
  if (!vendor) throw notFound('Vendor not found');
  if (vendor.status === 'ARCHIVED') throw conflict('Cannot add users to an archived vendor');

  const temporaryPassword = input.password ?? generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  let userId: string;
  try {
    userId = await db.transaction(async (tx) => {
      const [u] = await tx
        .insert(users)
        .values({
          email: input.email,
          passwordHash,
          displayName: input.displayName,
          role: input.role,
          mustChangePassword: true,
        })
        .returning({ id: users.id });
      await tx.insert(vendorMembers).values({ vendorId, userId: u!.id, createdBy: actor.id });
      return u!.id;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('A user with this email already exists');
    throw err;
  }
  await audit(db, actor, meta, {
    action: 'user.created',
    entityType: 'user',
    entityId: userId,
    vendorId,
    metadata: { role: input.role, email: input.email },
  });
  return { user: await getVendorUser(db, userId), temporaryPassword };
}

export async function updateVendorUser(db: Database, userId: string, input: UpdateUserInput, actor: SessionUser, meta: AuditMeta) {
  const current = await getVendorUser(db, userId);
  assertTestEmailForChange(current.email);
  if (current.vendorId) await assertVendorIsTestRecord(db, current.vendorId);

  if (input.vendorId !== undefined && input.vendorId !== current.vendorId) {
    const [target] = await db.select({ status: vendors.status, code: vendors.code }).from(vendors).where(eq(vendors.id, input.vendorId)).limit(1);
    if (!target) throw badRequest('Target vendor does not exist');
    assertTestCodeForChange(target.code, 'vendor');
    if (target.status === 'ARCHIVED') throw conflict('Cannot move a user to an archived vendor');
  }

  if (input.email !== undefined && input.email.toLowerCase() !== current.email.toLowerCase()) assertTestEmailForCreate(input.email);
  try {
    await db.transaction(async (tx) => {
      const patch: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
      if (input.displayName !== undefined) patch.displayName = input.displayName;
      if (input.email !== undefined) patch.email = input.email;
      if (input.role !== undefined) patch.role = input.role;
      if (input.isActive !== undefined) patch.isActive = input.isActive;
      await tx.update(users).set(patch).where(eq(users.id, userId));
      if (input.vendorId !== undefined && input.vendorId !== current.vendorId) {
        await tx.update(vendorMembers).set({ vendorId: input.vendorId }).where(eq(vendorMembers.userId, userId));
      }
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('A user with this email already exists');
    throw err;
  }
  // Deactivation, a role change or a vendor move must take effect immediately.
  if (input.isActive === false || input.role !== undefined || input.vendorId !== undefined || (input.email !== undefined && input.email.toLowerCase() !== current.email.toLowerCase())) {
    await revokeAllUserSessions(db, userId);
  }
  await audit(db, actor, meta, {
    action: input.isActive === undefined ? 'user.updated' : input.isActive ? 'user.activated' : 'user.deactivated',
    entityType: 'user',
    entityId: userId,
    vendorId: input.vendorId ?? current.vendorId,
    metadata: { fields: Object.keys(input), ...(input.vendorId ? { fromVendorId: current.vendorId, toVendorId: input.vendorId } : {}) },
  });
  return getVendorUser(db, userId);
}

/** Issues a fresh one-time temporary password, ends all of the user's sessions and clears any lockout. */
export async function resetVendorUserPassword(db: Database, userId: string, actor: SessionUser, meta: AuditMeta, chosenPassword?: string) {
  const current = await getVendorUser(db, userId);
  assertTestEmailForChange(current.email);
  if (current.vendorId) await assertVendorIsTestRecord(db, current.vendorId);
  const temporaryPassword = chosenPassword ?? generateTemporaryPassword();
  await db
    .update(users)
    .set({
      passwordHash: await hashPassword(temporaryPassword),
      mustChangePassword: true,
      failedLoginCount: 0,
      lockedUntil: null,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));
  await revokeAllUserSessions(db, userId);
  await audit(db, actor, meta, {
    action: 'user.password_reset',
    entityType: 'user',
    entityId: userId,
    vendorId: current.vendorId,
  });
  return { user: await getVendorUser(db, userId), temporaryPassword };
}

// ---------------------------------------------------------------- categories
const categoryColumns = {
  id: procurementCategories.id,
  code: procurementCategories.code,
  name: procurementCategories.name,
  description: procurementCategories.description,
  status: procurementCategories.status,
  createdAt: procurementCategories.createdAt,
  workbookCount: sql<number>`count(${masterWorkbooks.id})::int`,
};

const categoriesWithCounts = (db: Database) =>
  db
    .select(categoryColumns)
    .from(procurementCategories)
    .leftJoin(masterWorkbooks, eq(masterWorkbooks.categoryId, procurementCategories.id))
    .groupBy(procurementCategories.id);

const toAdminCategory = (r: { createdAt: Date } & Omit<AdminCategory, 'createdAt'>): AdminCategory => ({
  ...r,
  createdAt: r.createdAt.toISOString(),
});

export async function listCategories(db: Database, departmentId: string | null = null): Promise<AdminCategory[]> {
  const rows = await categoriesWithCounts(db).where(departmentId ? eq(procurementCategories.departmentId, departmentId) : undefined).orderBy(asc(procurementCategories.name));
  return rows.map(toAdminCategory);
}

async function getCategory(db: Database, id: string): Promise<AdminCategory> {
  const [row] = await categoriesWithCounts(db).where(eq(procurementCategories.id, id)).limit(1);
  if (!row) throw notFound('Category not found');
  return toAdminCategory(row);
}

export async function createCategory(db: Database, input: CreateCategoryInput, actor: SessionUser, meta: AuditMeta, scopeDepartmentId: string | null = null) {
  assertTestCodeForCreate(input.code, 'category');
  const departmentId = await resolveDepartmentForCreate(db, scopeDepartmentId);
  try {
    const [row] = await db
      .insert(procurementCategories)
      .values({ departmentId, code: input.code, name: input.name, description: input.description ?? null, createdBy: actor.id })
      .returning({ id: procurementCategories.id });
    await audit(db, actor, meta, {
      action: 'category.created',
      entityType: 'procurement_category',
      entityId: row!.id,
      metadata: { code: input.code, name: input.name },
    });
    return getCategory(db, row!.id);
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict(`A category with code ${input.code} already exists`);
    throw err;
  }
}

export async function updateCategory(db: Database, id: string, input: UpdateCategoryInput, actor: SessionUser, meta: AuditMeta) {
  const [existing] = await db.select({ code: procurementCategories.code }).from(procurementCategories).where(eq(procurementCategories.id, id)).limit(1);
  if (!existing) throw notFound('Category not found');
  assertTestCodeForChange(existing.code, 'category');
  const patch: Partial<typeof procurementCategories.$inferInsert> = { updatedAt: new Date() };
  if (input.code !== undefined) {
    assertTestCodeForCreate(input.code, 'category');
    patch.code = input.code;
  }
  if (input.name !== undefined) patch.name = input.name;
  if (input.description !== undefined) patch.description = input.description;
  if (input.status !== undefined) {
    patch.status = input.status;
    patch.archivedAt = input.status === 'ARCHIVED' ? new Date() : null;
  }
  let row: { id: string } | undefined;
  try {
    [row] = await db.update(procurementCategories).set(patch).where(eq(procurementCategories.id, id)).returning({ id: procurementCategories.id });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict(`A category with code ${input.code} already exists`);
    throw err;
  }
  if (!row) throw notFound('Category not found');
  if (input.code !== undefined) await syncVendorWorkbookCodes(db, { categoryId: id });
  await audit(db, actor, meta, {
    action: input.status !== undefined ? 'category.status_changed' : 'category.updated',
    entityType: 'procurement_category',
    entityId: id,
    metadata: { fields: Object.keys(input), ...(input.status !== undefined ? { status: input.status } : {}) },
  });
  return getCategory(db, id);
}
