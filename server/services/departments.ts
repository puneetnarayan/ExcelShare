import { and, asc, eq, sql } from 'drizzle-orm';
import { isSuperAdmin, type SessionUser } from '../../shared/schemas/auth.js';
import type {
  CreateDepartmentAdminInput,
  CreateDepartmentInput,
  DepartmentAdminRow,
  DepartmentRow,
  UpdateDepartmentAdminInput,
  UpdateDepartmentInput,
} from '../../shared/schemas/department.js';
import { hashPassword } from '../auth/password.js';
import { revokeAllUserSessions } from '../auth/session.js';
import { generateTemporaryPassword } from '../auth/temp-password.js';
import type { Database } from '../db/client.js';
import { departments, users } from '../db/schema/index.js';
import { conflict, forbidden, notFound } from '../http/errors.js';
import { recordActivity } from './audit.js';
import type { AuditMeta } from './admin.js';
import { isUniqueViolation } from './vendors.js';

const audit = (db: Database, actor: SessionUser, meta: AuditMeta, entry: Parameters<typeof recordActivity>[1]) =>
  recordActivity(db, { actorUserId: actor.id, actorRole: actor.role, ...meta, ...entry });

/** Department for something new: the chosen one (must be active), else BHQ (created on first use). */
export async function resolveDepartmentForCreate(db: Database, chosen: string | null): Promise<string> {
  if (chosen) {
    const [d] = await db.select({ id: departments.id, status: departments.status }).from(departments).where(eq(departments.id, chosen)).limit(1);
    if (!d) throw notFound('Department not found');
    if (d.status !== 'ACTIVE') throw conflict('This department is archived.');
    return d.id;
  }
  await db.insert(departments).values({ code: 'BHQ', name: 'BHQ' }).onConflictDoNothing();
  const [d] = await db.select({ id: departments.id }).from(departments).where(eq(sql`lower(${departments.code})`, 'bhq')).limit(1);
  return d!.id;
}

const counts = {
  vendorCount: sql<number>`(select count(*)::int from vendors v where v.department_id = departments.id)`,
  categoryCount: sql<number>`(select count(*)::int from procurement_categories c where c.department_id = departments.id)`,
  workbookCount: sql<number>`(select count(*)::int from master_workbooks m join procurement_categories c on c.id = m.category_id where c.department_id = departments.id)`,
  adminCount: sql<number>`(select count(*)::int from users u where u.role = 'ADMIN' and u.department_id = departments.id)`,
};
const departmentSelect = { id: departments.id, code: departments.code, name: departments.name, status: departments.status, createdAt: departments.createdAt, ...counts };
const toRow = (r: Omit<DepartmentRow, 'createdAt'> & { createdAt: Date }): DepartmentRow => ({ ...r, createdAt: r.createdAt.toISOString() });

/** The super admin sees every department; a department administrator only their own. */
export async function listDepartments(db: Database, user: SessionUser): Promise<DepartmentRow[]> {
  const rows = await db
    .select(departmentSelect)
    .from(departments)
    .where(isSuperAdmin(user) ? undefined : eq(departments.id, user.department!.id))
    .orderBy(asc(departments.name));
  return rows.map(toRow);
}

async function getDepartment(db: Database, id: string): Promise<DepartmentRow> {
  const [row] = await db.select(departmentSelect).from(departments).where(eq(departments.id, id)).limit(1);
  if (!row) throw notFound('Department not found');
  return toRow(row);
}

export async function createDepartment(
  db: Database,
  input: CreateDepartmentInput,
  actor: SessionUser,
  meta: AuditMeta,
): Promise<{ department: DepartmentRow; admin?: { user: DepartmentAdminRow; temporaryPassword: string } }> {
  let id: string;
  try {
    const [row] = await db.insert(departments).values({ code: input.code, name: input.name }).returning({ id: departments.id });
    id = row!.id;
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict(`A department with code ${input.code} already exists`);
    throw err;
  }
  await audit(db, actor, meta, { action: 'department.created', entityType: 'department', entityId: id, metadata: { code: input.code, name: input.name } });
  const admin = input.admin ? await createDepartmentAdmin(db, id, input.admin, actor, meta) : undefined;
  return { department: await getDepartment(db, id), ...(admin ? { admin } : {}) };
}

export async function updateDepartment(db: Database, id: string, input: UpdateDepartmentInput, actor: SessionUser, meta: AuditMeta): Promise<DepartmentRow> {
  const cur = await getDepartment(db, id);
  const patch: Partial<typeof departments.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) patch.name = input.name;
  if (input.status !== undefined) {
    patch.status = input.status;
    patch.archivedAt = input.status === 'ARCHIVED' ? new Date() : null;
  }
  await db.update(departments).set(patch).where(eq(departments.id, id));
  await audit(db, actor, meta, { action: input.status !== undefined ? 'department.status_changed' : 'department.updated', entityType: 'department', entityId: id, metadata: { code: cur.code, fields: Object.keys(input) } });
  return getDepartment(db, id);
}

// ---------------------------------------------------------------- department administrators
const adminSelect = {
  id: users.id,
  email: users.email,
  displayName: users.displayName,
  isActive: users.isActive,
  mustChangePassword: users.mustChangePassword,
  lastLoginAt: users.lastLoginAt,
  createdAt: users.createdAt,
};
const toAdminRow = (r: Omit<DepartmentAdminRow, 'lastLoginAt' | 'createdAt'> & { lastLoginAt: Date | null; createdAt: Date }): DepartmentAdminRow => ({
  ...r,
  lastLoginAt: r.lastLoginAt?.toISOString() ?? null,
  createdAt: r.createdAt.toISOString(),
});

export async function listDepartmentAdmins(db: Database, departmentId: string): Promise<DepartmentAdminRow[]> {
  const rows = await db.select(adminSelect).from(users).where(and(eq(users.role, 'ADMIN'), eq(users.departmentId, departmentId))).orderBy(asc(users.displayName));
  return rows.map(toAdminRow);
}

async function getDepartmentAdmin(db: Database, userId: string): Promise<DepartmentAdminRow & { departmentId: string }> {
  const [row] = await db.select({ ...adminSelect, departmentId: users.departmentId }).from(users).where(and(eq(users.id, userId), eq(users.role, 'ADMIN'))).limit(1);
  // The super admin (no department) is never managed here.
  if (!row || !row.departmentId) throw notFound('Administrator not found');
  return { ...toAdminRow(row), departmentId: row.departmentId };
}

/** A department administrator may only manage administrators of their own department. */
export function assertDepartmentAccess(user: SessionUser, departmentId: string): void {
  if (!isSuperAdmin(user) && user.department?.id !== departmentId) throw forbidden('You can only manage your own department.');
}

export async function createDepartmentAdmin(
  db: Database,
  departmentId: string,
  input: CreateDepartmentAdminInput,
  actor: SessionUser,
  meta: AuditMeta,
): Promise<{ user: DepartmentAdminRow; temporaryPassword: string }> {
  assertDepartmentAccess(actor, departmentId);
  const dept = await getDepartment(db, departmentId);
  if (dept.status !== 'ACTIVE') throw conflict('This department is archived.');
  const temporaryPassword = input.password ?? generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  let id: string;
  try {
    const [u] = await db
      .insert(users)
      .values({ email: input.email, passwordHash, displayName: input.displayName, role: 'ADMIN', departmentId, mustChangePassword: true })
      .returning({ id: users.id });
    id = u!.id;
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('A user with this email already exists');
    throw err;
  }
  await audit(db, actor, meta, { action: 'department_admin.created', entityType: 'user', entityId: id, metadata: { email: input.email, department: dept.code } });
  return { user: toAdminRow((await db.select(adminSelect).from(users).where(eq(users.id, id)))[0]!), temporaryPassword };
}

export async function updateDepartmentAdmin(db: Database, userId: string, input: UpdateDepartmentAdminInput, actor: SessionUser, meta: AuditMeta): Promise<DepartmentAdminRow> {
  const cur = await getDepartmentAdmin(db, userId);
  assertDepartmentAccess(actor, cur.departmentId);
  if (input.isActive === false && userId === actor.id) throw conflict('You cannot deactivate your own account.');
  const patch: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
  if (input.displayName !== undefined) patch.displayName = input.displayName;
  if (input.email !== undefined) patch.email = input.email;
  if (input.isActive !== undefined) patch.isActive = input.isActive;
  try {
    await db.update(users).set(patch).where(eq(users.id, userId));
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('A user with this email already exists');
    throw err;
  }
  if (input.isActive === false || (input.email !== undefined && input.email.toLowerCase() !== cur.email.toLowerCase())) await revokeAllUserSessions(db, userId);
  await audit(db, actor, meta, { action: input.isActive === undefined ? 'department_admin.updated' : input.isActive ? 'department_admin.activated' : 'department_admin.deactivated', entityType: 'user', entityId: userId, metadata: { fields: Object.keys(input) } });
  return toAdminRow((await db.select(adminSelect).from(users).where(eq(users.id, userId)))[0]!);
}

export async function resetDepartmentAdminPassword(db: Database, userId: string, actor: SessionUser, meta: AuditMeta, chosenPassword?: string): Promise<{ user: DepartmentAdminRow; temporaryPassword: string }> {
  const cur = await getDepartmentAdmin(db, userId);
  assertDepartmentAccess(actor, cur.departmentId);
  const temporaryPassword = chosenPassword ?? generateTemporaryPassword();
  await db.update(users).set({ passwordHash: await hashPassword(temporaryPassword), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null, updatedAt: new Date() }).where(eq(users.id, userId));
  await revokeAllUserSessions(db, userId);
  await audit(db, actor, meta, { action: 'department_admin.password_reset', entityType: 'user', entityId: userId });
  return { user: toAdminRow((await db.select(adminSelect).from(users).where(eq(users.id, userId)))[0]!), temporaryPassword };
}

