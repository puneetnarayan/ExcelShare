import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import {
  freeCode,
  NO_DEPARTMENT_CODE,
  NO_DEPARTMENT_NAME,
  withLinked,
  type DeleteDepartmentInput,
  type DeleteDepartmentResult,
  type MoveOrphansInput,
  type MoveOrphansResult,
  type Orphans,
  type Renamed,
} from '../../shared/schemas/department-delete.js';
import { testRecordsOnly } from '../config/test-records.js';
import type { Database } from '../db/client.js';
import { cellChangeHistory, departments, masterWorkbooks, procurementCategories, sessions, users, vendorAssignments, vendors } from '../db/schema/index.js';
import { conflict, notFound, validationFailed } from '../http/errors.js';
import type { DepartmentRow, UpdateDepartmentInput } from '../../shared/schemas/department.js';
import { workbookDepartment } from '../authz/department-scope.js';
import type { AuditMeta } from './admin.js';
import { recordActivity } from './audit.js';
import { listDepartments, updateDepartment } from './departments.js';
import { eraseUser } from './purge.js';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
const isNoDept = (code: string) => code.toUpperCase() === NO_DEPARTMENT_CODE;

async function lockDepartment(tx: Tx, id: string) {
  if (testRecordsOnly()) throw conflict('Departments cannot be deleted or moved in a preview: it shares the live database.');
  const [d] = await tx.select().from(departments).where(eq(departments.id, id)).for('update').limit(1);
  if (!d) throw notFound('Department not found');
  return d;
}

async function noDepartmentId(db: Database | Tx, create: boolean): Promise<string | null> {
  if (create) await db.insert(departments).values({ code: NO_DEPARTMENT_CODE, name: NO_DEPARTMENT_NAME }).onConflictDoNothing();
  const [d] = await db.select({ id: departments.id }).from(departments).where(eq(sql`lower(${departments.code})`, NO_DEPARTMENT_CODE.toLowerCase())).limit(1);
  return d?.id ?? null;
}

/** All departments; "No department" comes last, and only while something waits in it. */
export async function listDepartmentsShown(db: Database, user: SessionUser): Promise<DepartmentRow[]> {
  const rows = await listDepartments(db, user);
  return [...rows.filter((r) => !isNoDept(r.code)), ...rows.filter((r) => isNoDept(r.code) && r.vendorCount + r.categoryCount + r.adminCount > 0)];
}

/** "No department" is kept by the app: it cannot be renamed, archived or given administrators. */
export async function assertRealDepartment(db: Database, id: string): Promise<void> {
  if (id === (await noDepartmentId(db, false))) throw conflict('"No department" is kept by the app and cannot be changed. Move its items into a department instead.');
}
export function assertFreeDepartmentCode(code: string): void {
  if (isNoDept(code)) throw conflict('This code is used by the app itself. Choose another one.');
}
/** An administrator waiting under "No department" cannot be switched on there. */
export async function assertAdminHasDepartment(db: Database, userId: string): Promise<void> {
  const [u] = await db.select({ d: users.departmentId }).from(users).where(eq(users.id, userId)).limit(1);
  if (u?.d && u.d === (await noDepartmentId(db, false))) throw conflict('Move this administrator into a department first.');
}
/** New vendors and packages need a real, active department. */
export async function assertCanCreateIn(db: Database, departmentId: string | null): Promise<void> {
  const [d] = await db.select({ code: departments.code, status: departments.status }).from(departments).where(departmentId ? eq(departments.id, departmentId) : eq(sql`lower(${departments.code})`, 'bhq')).limit(1);
  if (d && (isNoDept(d.code) || d.status !== 'ACTIVE')) throw conflict('Choose a department in the sidebar first: nothing new can be added here.');
}

/** Rename, archive or restore. Restoring also brings back the vendors that "delete everything" had switched off. */
export async function changeDepartment(db: Database, id: string, input: UpdateDepartmentInput, actor: SessionUser, meta: AuditMeta): Promise<DepartmentRow> {
  await assertRealDepartment(db, id);
  if (input.status === 'ACTIVE') {
    const [d] = await db.select({ at: departments.archivedAt }).from(departments).where(eq(departments.id, id)).limit(1);
    await reviveVendors(db, id, d?.at ?? null);
  }
  return updateDepartment(db, id, input, actor, meta);
}

/** Gives packages and vendors another department. A code the target already uses gets a number (ABB becomes ABB_2): codes are unique per department. */
async function moveItems(tx: Tx, target: string, packageIds: string[], vendorIds: string[]): Promise<Renamed[]> {
  const renamed: Renamed[] = [];
  const now = new Date();
  for (const [table, ids] of [[procurementCategories, packageIds], [vendors, vendorIds]] as const) {
    if (!ids.length) continue;
    const taken = new Set((await tx.select({ code: table.code }).from(table).where(eq(table.departmentId, target))).map((r) => r.code.toLowerCase()));
    const plain: string[] = [];
    for (const r of await tx.select({ id: table.id, code: table.code }).from(table).where(inArray(table.id, ids)).orderBy(asc(table.code))) {
      const code = freeCode(r.code, taken);
      if (code === r.code) plain.push(r.id);
      else {
        renamed.push({ from: r.code, to: code });
        await tx.update(table).set({ departmentId: target, code, updatedAt: now }).where(eq(table.id, r.id));
      }
    }
    if (plain.length) await tx.update(table).set({ departmentId: target, updatedAt: now }).where(inArray(table.id, plain));
  }
  return renamed;
}

/** Vendors that "delete everything" switched off carry the very moment their department was archived; vendors archived on their own do not. */
export async function reviveVendors(db: Database | Tx, departmentId: string, archivedAt: Date | null): Promise<void> {
  if (!archivedAt) return;
  await db
    .update(vendors)
    .set({ status: 'ACTIVE', archivedAt: null, updatedAt: new Date() })
    .where(and(eq(vendors.departmentId, departmentId), eq(vendors.status, 'ARCHIVED'), eq(vendors.archivedAt, archivedAt)));
}

/**
 * Deletes a department. "keep": the department is removed; its packages, master workbooks and vendors wait under "No department", where
 * the vendors can read but not edit. "all": the department goes to Archived with everything in it and its vendors and administrators can
 * no longer sign in; it can be restored, or deleted permanently (purgeDepartment).
 */
export async function deleteDepartment(db: Database, id: string, mode: DeleteDepartmentInput['mode'], actor: SessionUser, meta: AuditMeta): Promise<DeleteDepartmentResult> {
  const out = await db.transaction(async (tx) => {
    const d = await lockDepartment(tx, id);
    if (isNoDept(d.code)) throw conflict('"No department" cannot be deleted. Move its packages and vendors into a department instead.');
    const pkgs = (await tx.select({ id: procurementCategories.id }).from(procurementCategories).where(eq(procurementCategories.departmentId, id))).map((r) => r.id);
    const vens = (await tx.select({ id: vendors.id }).from(vendors).where(eq(vendors.departmentId, id))).map((r) => r.id);
    const adms = (await tx.select({ id: users.id }).from(users).where(and(eq(users.role, 'ADMIN'), eq(users.departmentId, id)))).map((r) => r.id);
    const wbs = pkgs.length ? (await tx.select({ id: masterWorkbooks.id }).from(masterWorkbooks).where(inArray(masterWorkbooks.categoryId, pkgs))).map((r) => r.id) : [];
    const now = new Date();
    let renamed: Renamed[] = [];
    if (mode === 'all') {
      const at = d.status === 'ARCHIVED' && d.archivedAt ? d.archivedAt : now;
      await tx.update(departments).set({ status: 'ARCHIVED', archivedAt: at, updatedAt: now }).where(eq(departments.id, id));
      await tx.update(vendors).set({ status: 'ARCHIVED', archivedAt: at, updatedAt: now }).where(and(eq(vendors.departmentId, id), eq(vendors.status, 'ACTIVE')));
    } else {
      await reviveVendors(tx, id, d.archivedAt);
      const target = (await noDepartmentId(tx, true))!;
      renamed = await moveItems(tx, target, pkgs, vens);
      // Read only until the package has a department again. No "frozen by": that tells this freeze from one the Admin made.
      if (wbs.length) await tx.update(vendorAssignments).set({ frozenAt: now, frozenBy: null, updatedAt: now }).where(and(inArray(vendorAssignments.masterWorkbookId, wbs), isNull(vendorAssignments.frozenAt)));
      if (adms.length) {
        await tx.update(users).set({ departmentId: target, isActive: false, updatedAt: now }).where(inArray(users.id, adms));
        await tx.update(sessions).set({ revokedAt: now }).where(and(inArray(sessions.userId, adms), isNull(sessions.revokedAt)));
      }
      await tx.delete(departments).where(eq(departments.id, id));
    }
    return { code: d.code, name: d.name, result: { mode, packages: pkgs.length, workbooks: wbs.length, vendors: vens.length, admins: adms.length, renamed } };
  });
  await recordActivity(db, { actorUserId: actor.id, actorRole: actor.role, ...meta, action: 'department.deleted', entityType: 'department', entityId: id, metadata: { code: out.code, name: out.name, ...out.result } });
  return out.result;
}

/** What waits under "No department". */
export async function listOrphans(db: Database | Tx): Promise<Orphans> {
  const dept = await noDepartmentId(db, false);
  if (!dept) return { packages: [], vendors: [], admins: [] };
  const pkgs = await db
    .select({ id: procurementCategories.id, code: procurementCategories.code, name: procurementCategories.name })
    .from(procurementCategories)
    .where(eq(procurementCategories.departmentId, dept))
    .orderBy(asc(procurementCategories.code));
  const wbs = pkgs.length ? await db.select({ id: masterWorkbooks.id, pkg: masterWorkbooks.categoryId }).from(masterWorkbooks).where(inArray(masterWorkbooks.categoryId, pkgs.map((p) => p.id))) : [];
  const links = wbs.length
    ? await db.select({ wb: vendorAssignments.masterWorkbookId, vendor: vendorAssignments.vendorId }).from(vendorAssignments).where(and(inArray(vendorAssignments.masterWorkbookId, wbs.map((w) => w.id)), eq(vendorAssignments.status, 'ACTIVE')))
    : [];
  const pkgOf = new Map(wbs.map((w) => [w.id, w.pkg]));
  return {
    packages: pkgs.map((p) => ({ ...p, workbookCount: wbs.filter((w) => w.pkg === p.id).length, vendorIds: [...new Set(links.filter((l) => pkgOf.get(l.wb) === p.id).map((l) => l.vendor))] })),
    vendors: await db.select({ id: vendors.id, code: vendors.code, name: vendors.name }).from(vendors).where(eq(vendors.departmentId, dept)).orderBy(asc(vendors.code)),
    admins: await db.select({ id: users.id, email: users.email, name: users.displayName }).from(users).where(and(eq(users.role, 'ADMIN'), eq(users.departmentId, dept))).orderBy(asc(users.email)),
  };
}

/** Moves packages (with their workbooks and vendors) out of "No department". Their vendors can edit again, except where the Admin had frozen them. */
export async function moveOrphans(db: Database, input: MoveOrphansInput, actor: SessionUser, meta: AuditMeta): Promise<MoveOrphansResult> {
  const out = await db.transaction(async (tx) => {
    const d = await lockDepartment(tx, input.departmentId);
    if (isNoDept(d.code) || d.status !== 'ACTIVE') throw conflict('Choose an active department.');
    const here = await listOrphans(tx);
    const all = withLinked(here.packages, input.packageIds, input.vendorIds);
    const pkgs = here.packages.filter((p) => all.packageIds.has(p.id)).map((p) => p.id);
    const vens = here.vendors.filter((v) => all.vendorIds.has(v.id)).map((v) => v.id);
    const adms = here.admins.filter((a) => input.adminIds.includes(a.id)).map((a) => a.id);
    if (!pkgs.length && !vens.length && !adms.length) throw conflict('These items already have a department. Reload the page.');
    const renamed = await moveItems(tx, d.id, pkgs, vens);
    if (pkgs.length)
      await tx
        .update(vendorAssignments)
        .set({ frozenAt: null, updatedAt: new Date() })
        .where(and(inArray(vendorAssignments.masterWorkbookId, tx.select({ id: masterWorkbooks.id }).from(masterWorkbooks).where(inArray(masterWorkbooks.categoryId, pkgs))), isNotNull(vendorAssignments.frozenAt), isNull(vendorAssignments.frozenBy)));
    if (adms.length) await tx.update(users).set({ departmentId: d.id, updatedAt: new Date() }).where(inArray(users.id, adms));
    return { code: d.code, result: { packages: pkgs.length, vendors: vens.length, admins: adms.length, renamed } };
  });
  await recordActivity(db, { actorUserId: actor.id, actorRole: actor.role, ...meta, action: 'department.items_moved', entityType: 'department', entityId: input.departmentId, metadata: { code: out.code, ...out.result } });
  return out.result;
}

/** A package without a department is read only for its vendors, so nobody can be assigned to it or unfrozen in it. */
export async function assertHasDepartment(db: Database, masterWorkbookId: string): Promise<void> {
  const dept = await workbookDepartment(db, masterWorkbookId);
  if (dept && dept === (await noDepartmentId(db, false))) throw conflict('This package has no department. Move it into a department first (Departments page).');
}
export async function assertAssignmentHasDepartment(db: Database, assignmentId: string): Promise<void> {
  const [a] = await db.select({ m: vendorAssignments.masterWorkbookId }).from(vendorAssignments).where(eq(vendorAssignments.id, assignmentId)).limit(1);
  if (a) await assertHasDepartment(db, a.m);
}

/**
 * Deletes an ARCHIVED department and everything in it for good. Works item by item and stops after `budgetMs`; the page then asks again
 * until `done`. If it is interrupted, the department stays in Archived with what is left and the delete can simply be repeated.
 */
export async function purgeDepartment(db: Database, id: string, confirm: string, actor: SessionUser, meta: AuditMeta, budgetMs = 20_000): Promise<{ done: boolean; left: number; code: string; name: string }> {
  const d = await db.transaction((tx) => lockDepartment(tx, id));
  if (d.status !== 'ARCHIVED') throw conflict('Delete this department first. Only archived departments can be deleted permanently.');
  if (confirm.trim().toLowerCase() !== d.code.toLowerCase()) throw validationFailed([{ path: 'confirm', message: `Type the code ${d.code} to confirm.` }]);
  const until = Date.now() + budgetMs;
  const pkgs = await db.select({ id: procurementCategories.id }).from(procurementCategories).where(eq(procurementCategories.departmentId, id));
  const vens = await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.departmentId, id));
  let left = pkgs.length + vens.length;
  const now = new Date();
  for (const p of pkgs) {
    if (Date.now() >= until) return { done: false, left, code: d.code, name: d.name };
    await db.transaction(async (tx) => {
      await tx.update(procurementCategories).set({ status: 'ARCHIVED', archivedAt: now }).where(eq(procurementCategories.id, p.id));
      await tx.execute(sql`select purge_category(${p.id}::uuid)`);
    });
    left--;
  }
  for (const v of vens) {
    if (Date.now() >= until) return { done: false, left, code: d.code, name: d.name };
    await db.transaction(async (tx) => {
      await tx.update(vendors).set({ status: 'ARCHIVED', archivedAt: now }).where(eq(vendors.id, v.id));
      await tx.execute(sql`select purge_vendor(${v.id}::uuid)`);
    });
    left--;
  }
  await db.transaction(async (tx) => {
    const adms = await tx.select({ id: users.id }).from(users).where(and(eq(users.role, 'ADMIN'), eq(users.departmentId, id)));
    for (const a of adms) {
      // An administrator who also changed cells outside this department: that history is kept, so the account is only switched off.
      const [used] = await tx.select({ id: cellChangeHistory.id }).from(cellChangeHistory).where(eq(cellChangeHistory.changedBy, a.id)).limit(1);
      if (used) await tx.update(users).set({ isActive: false, departmentId: (await noDepartmentId(tx, true))! }).where(eq(users.id, a.id));
      else await eraseUser(tx, a.id);
    }
    await tx.delete(departments).where(eq(departments.id, id));
  });
  await recordActivity(db, { actorUserId: actor.id, actorRole: actor.role, ...meta, action: 'department.purged', entityType: 'department', entityId: id, metadata: { code: d.code, name: d.name } });
  return { done: true, left: 0, code: d.code, name: d.name };
}
