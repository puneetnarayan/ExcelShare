import { ensureReviewColumn } from './review-columns.js';
import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { buildVendorWorkbookCode } from '../../shared/naming.js';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { resolveChangeColour, type AssignableVendor, type AssignmentOverview, type AssignmentRow, type AssignVendorsInput, type AssignVendorsResult, type VendorWorkbookRow } from '../../shared/schemas/assignment.js';
import { assertTestCodeForChange } from '../config/test-records.js';
import type { Database } from '../db/client.js';
import type { AssignableUser } from '../../shared/schemas/assignment.js';
import { orUntilMigrated } from '../db/tolerant.js';
import {
  masterSheets,
  masterWorkbooks,
  procurementCategories,
  submissions,
  vendorAssignments,
  vendorSheets,
  users,
  vendorMembers,
  vendorWorkbookExcelPasswords,
  vendorWorkbookUsers,
  vendorWorkbooks,
  vendors,
} from '../db/schema/index.js';
import { assignmentFlags } from '../authz/vendor-access.js';
import { conflict, notFound, validationFailed } from '../http/errors.js';
import type { AuditMeta } from './admin.js';
import { recordActivity } from './audit.js';
import { newExcelPassword } from './excel-password-default.js';
import { isUniqueViolation } from './vendors.js';

/*
 * Phase 5: assigning a master workbook to vendors and generating one workbook per vendor.
 *
 * Reuses the Phase 1 tables unchanged: vendor_assignments (one per master + vendor), vendor_workbooks (the
 * vendor's own workbook, named <category code>_<vendor code>), vendor_sheets (one per master worksheet).
 * Structure (columns, rows, permissions, validations, formatting) is READ from the master by stable ids when the
 * vendor opens the workbook, so it can never drift or be lost; everything a vendor types goes to vendor_responses,
 * keyed by that vendor's own vendor_sheet. Nothing here writes to master_* tables or to another vendor's rows.
 */

async function loadMaster(db: Database, masterId: string) {
  const [row] = await db
    .select({
      id: masterWorkbooks.id,
      code: masterWorkbooks.code,
      name: masterWorkbooks.name,
      status: masterWorkbooks.status,
      categoryCode: procurementCategories.code,
      categoryName: procurementCategories.name,
      departmentId: procurementCategories.departmentId,
    })
    .from(masterWorkbooks)
    .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
    .where(eq(masterWorkbooks.id, masterId))
    .limit(1);
  if (!row) throw notFound('Workbook not found');
  return row;
}

const userCols = { id: users.id, email: users.email, displayName: users.displayName, role: users.role, isActive: users.isActive };

/** Every sign-in account of the given vendors, grouped by vendor id. */
async function usersOfVendors(db: Database, vendorIds: string[]): Promise<Map<string, AssignableUser[]>> {
  const out = new Map<string, AssignableUser[]>();
  if (!vendorIds.length) return out;
  const rows = await db
    .select({ vendorId: vendorMembers.vendorId, ...userCols })
    .from(vendorMembers)
    .innerJoin(users, eq(users.id, vendorMembers.userId))
    .where(inArray(vendorMembers.vendorId, vendorIds))
    .orderBy(asc(users.email));
  for (const { vendorId, ...u } of rows) out.set(vendorId, [...(out.get(vendorId) ?? []), u]);
  return out;
}

/** The users allotted to each of the given vendor workbooks. */
async function usersOfWorkbooks(db: Database, workbookIds: string[]): Promise<Map<string, AssignableUser[]>> {
  const out = new Map<string, AssignableUser[]>();
  if (!workbookIds.length) return out;
  const rows = await db
    .select({ wb: vendorWorkbookUsers.vendorWorkbookId, ...userCols })
    .from(vendorWorkbookUsers)
    .innerJoin(users, eq(users.id, vendorWorkbookUsers.userId))
    .where(inArray(vendorWorkbookUsers.vendorWorkbookId, workbookIds))
    .orderBy(asc(users.email));
  for (const { wb, ...u } of rows) out.set(wb, [...(out.get(wb) ?? []), u]);
  return out;
}

export async function getAssignments(db: Database, masterId: string): Promise<AssignmentOverview> {
  const master = await loadMaster(db, masterId);
  // Cc lists (migration 0006) and the change colour (0008) are left out until those migrations are applied.
  const rowsWith = (cc: SQL<string[]> | typeof vendorAssignments.ccEmails, colour: SQL<string | null> | typeof vendorAssignments.changeColour) =>
    db
    .select({
      assignmentId: vendorAssignments.id,
      assignmentStatus: vendorAssignments.status,
      assignedAt: vendorAssignments.assignedAt,
      vendorId: vendors.id,
      vendorCode: vendors.code,
      vendorName: vendors.name,
      vendorStatus: vendors.status,
      vendorContactEmail: vendors.contactEmail,
      ccEmails: cc,
      changeColour: colour,
      vendorWorkbookId: vendorWorkbooks.id,
      workbookCode: vendorWorkbooks.code,
      workbookStatus: vendorWorkbooks.status,
      lastActivityAt: vendorWorkbooks.lastActivityAt,
    })
    .from(vendorAssignments)
    .innerJoin(vendors, eq(vendors.id, vendorAssignments.vendorId))
    .innerJoin(vendorWorkbooks, eq(vendorWorkbooks.assignmentId, vendorAssignments.id))
    // A vendor that was un-assigned is not listed; it is offered again in the list of people to choose.
    .where(and(eq(vendorAssignments.masterWorkbookId, masterId), eq(vendorAssignments.status, 'ACTIVE')))
    .orderBy(asc(vendors.code));
  const rows = await orUntilMigrated(
    () => rowsWith(vendorAssignments.ccEmails, vendorAssignments.changeColour),
    () => rowsWith(sql<string[]>`'{}'::text[]`, sql<string | null>`null`),
  );

  const wbIds = rows.map((r) => r.vendorWorkbookId);
  const sheetCounts = new Map<string, number>();
  const latest = new Map<string, AssignmentRow['submission']>();
  if (wbIds.length) {
    const counts = await db
      .select({ id: vendorSheets.vendorWorkbookId, n: sql<number>`count(*)::int` })
      .from(vendorSheets)
      .where(and(inArray(vendorSheets.vendorWorkbookId, wbIds), isNull(vendorSheets.archivedAt)))
      .groupBy(vendorSheets.vendorWorkbookId);
    for (const c of counts) sheetCounts.set(c.id, c.n);
    const subs = await db.select().from(submissions).where(inArray(submissions.vendorWorkbookId, wbIds)).orderBy(desc(submissions.roundNumber));
    for (const s of subs) {
      if (latest.has(s.vendorWorkbookId)) continue; // newest round first
      latest.set(s.vendorWorkbookId, { round: s.roundNumber, status: s.status, submittedAt: s.submittedAt.toISOString(), reviewedAt: s.reviewedAt?.toISOString() ?? null });
    }
  }
  const wbUsers = await usersOfWorkbooks(db, wbIds);
  const assignments: AssignmentRow[] = rows.map((r) => ({
    assignmentId: r.assignmentId,
    vendorId: r.vendorId,
    vendorCode: r.vendorCode,
    vendorName: r.vendorName,
    vendorStatus: r.vendorStatus,
    vendorContactEmail: r.vendorContactEmail,
    ccEmails: r.ccEmails,
    changeColour: resolveChangeColour(r.changeColour),
    users: wbUsers.get(r.vendorWorkbookId) ?? [],
    assignmentStatus: r.assignmentStatus,
    assignedAt: r.assignedAt.toISOString(),
    vendorWorkbookId: r.vendorWorkbookId,
    workbookCode: r.workbookCode,
    fileName: `${r.workbookCode}.xlsx`,
    workbookStatus: r.workbookStatus,
    lastActivityAt: r.lastActivityAt?.toISOString() ?? null,
    sheetCount: sheetCounts.get(r.vendorWorkbookId) ?? 0,
    submission: latest.get(r.vendorWorkbookId) ?? null,
  }));

  const assignedIds = new Set(assignments.map((a) => a.vendorId));
  // Only this package's department can be assigned (vendors are separate per department).
  const active = await db
    .select()
    .from(vendors)
    .where(and(eq(vendors.status, 'ACTIVE'), eq(vendors.departmentId, master.departmentId)))
    .orderBy(asc(vendors.name))
    .limit(1000);
  const vendorUsers = await usersOfVendors(db, active.map((v) => v.id));
  const list: AssignableVendor[] = active.map((v) => ({ id: v.id, code: v.code, name: v.name, status: v.status, assigned: assignedIds.has(v.id), users: vendorUsers.get(v.id) ?? [] }));
  return { masterWorkbookId: master.id, categoryCode: master.categoryCode, categoryName: master.categoryName, vendors: list, assignments };
}

/** Picks <package>_<vendor>, adding _2, _3 ... only if another master workbook of the same category already took it. */
async function freeCode(db: Database, packageCode: string, vendorCode: string, selfId?: string): Promise<string> {
  const base = buildVendorWorkbookCode(packageCode, vendorCode);
  for (let n = 1; n < 100; n++) {
    const candidate = n === 1 ? base : `${base}_${n}`;
    const [hit] = await db.select({ id: vendorWorkbooks.id }).from(vendorWorkbooks).where(sql`lower(${vendorWorkbooks.code}) = lower(${candidate})`).limit(1);
    if (!hit || hit.id === selfId) return candidate;
  }
  throw conflict('Could not find a free workbook code for this vendor');
}

/**
 * Assigns the master workbook to the chosen vendors. Idempotent: re-assigning an existing vendor creates nothing new
 * (it only adds worksheets that were added to the master since, and re-activates a revoked assignment).
 * All vendors are handled in ONE transaction: either every workbook is generated or none.
 */
export async function assignVendors(db: Database, masterId: string, input: AssignVendorsInput, actor: SessionUser, meta: AuditMeta): Promise<AssignVendorsResult> {
  const vendorIds = [...new Set(input.vendorIds)];
  const results: AssignVendorsResult['results'] = [];
  try {
    await db.transaction(async (tx) => {
      const [master] = await tx.select().from(masterWorkbooks).where(eq(masterWorkbooks.id, masterId)).for('update').limit(1);
      if (!master) throw notFound('Workbook not found');
      assertTestCodeForChange(master.code, 'workbook');
      if (master.status === 'ARCHIVED') throw conflict('This workbook is archived. Restore it before assigning vendors.');
      const [cat] = await tx.select().from(procurementCategories).where(eq(procurementCategories.id, master.categoryId)).limit(1);
      if (!cat) throw notFound('Category not found');

      const chosen = await tx.select().from(vendors).where(inArray(vendors.id, vendorIds));
      if (chosen.length !== vendorIds.length) throw validationFailed([{ path: 'vendorIds', message: 'One or more vendors do not exist' }]);
      const otherDept = chosen.filter((v) => v.departmentId && v.departmentId !== cat.departmentId);
      if (otherDept.length) throw validationFailed([{ path: 'vendorIds', message: `These vendors belong to another department: ${otherDept.map((v) => v.code).join(', ')}` }]);
      const inactive = chosen.filter((v) => v.status !== 'ACTIVE');
      if (inactive.length) throw validationFailed([{ path: 'vendorIds', message: `Only active vendors can be assigned (not active: ${inactive.map((v) => v.code).join(', ')})` }]);
      for (const v of chosen) assertTestCodeForChange(v.code, 'vendor');

      // The people who get access: each must be an active account of one of the chosen vendors.
      const wanted = [...new Set(input.userIds ?? [])];
      const members = wanted.length
        ? await tx
            .select({ userId: vendorMembers.userId, vendorId: vendorMembers.vendorId, isActive: users.isActive, email: users.email })
            .from(vendorMembers)
            .innerJoin(users, eq(users.id, vendorMembers.userId))
            .where(and(inArray(vendorMembers.userId, wanted), inArray(vendorMembers.vendorId, vendorIds)))
        : [];
      if (members.length !== wanted.length) throw validationFailed([{ path: 'userIds', message: 'Each user must belong to one of the chosen vendors' }]);
      const disabled = members.filter((m) => !m.isActive);
      if (disabled.length) throw validationFailed([{ path: 'userIds', message: `These users are deactivated: ${disabled.map((m) => m.email).join(', ')}` }]);

      const sheets = await tx
        .select({ id: masterSheets.id })
        .from(masterSheets)
        .where(and(eq(masterSheets.masterWorkbookId, masterId), isNull(masterSheets.archivedAt), isNull(masterSheets.extraForVendorWorkbookId)))
        .orderBy(asc(masterSheets.position));

      for (const vendor of [...chosen].sort((a, b) => a.code.localeCompare(b.code))) {
        let outcome: 'created' | 'reactivated' | 'unchanged' = 'unchanged';
        let [assignment] = await tx
          .select()
          .from(vendorAssignments)
          .where(and(eq(vendorAssignments.masterWorkbookId, masterId), eq(vendorAssignments.vendorId, vendor.id)))
          .limit(1);
        if (!assignment) {
          [assignment] = await tx.insert(vendorAssignments).values({ masterWorkbookId: masterId, vendorId: vendor.id, assignedBy: actor.id, ...(input.changeColour ? { changeColour: input.changeColour.toLowerCase() } : {}) }).returning();
          outcome = 'created';
        } else if (assignment.status === 'REVOKED') {
          [assignment] = await tx
            .update(vendorAssignments)
            .set({ status: 'ACTIVE', revokedAt: null, revokedBy: null, assignedBy: actor.id, assignedAt: new Date(), updatedAt: new Date() })
            .where(eq(vendorAssignments.id, assignment.id))
            .returning();
          outcome = 'reactivated';
        }
        let [wb] = await tx.select().from(vendorWorkbooks).where(eq(vendorWorkbooks.assignmentId, assignment!.id)).limit(1);
        if (!wb) {
          const code = await freeCode(tx, cat.code, vendor.code);
          [wb] = await tx
            .insert(vendorWorkbooks)
            .values({ assignmentId: assignment!.id, masterWorkbookId: masterId, vendorId: vendor.id, code, name: code, syncedVersion: master.currentVersion })
            .returning();
          // The vendor's Excel file is password-protected from the start; the Admin can read, change or remove the password.
          await tx.insert(vendorWorkbookExcelPasswords).values({ vendorWorkbookId: wb!.id, password: newExcelPassword(), setBy: actor.id }).onConflictDoNothing();
        }
        const grants = members.filter((m) => m.vendorId === vendor.id);
        // Assigned again after a removal: only the people picked now get access, not those who had it before.
        if (outcome === 'reactivated' && grants.length) await tx.delete(vendorWorkbookUsers).where(eq(vendorWorkbookUsers.vendorWorkbookId, wb!.id));
        let granted = 0;
        if (grants.length) {
          const added = await tx
            .insert(vendorWorkbookUsers)
            .values(grants.map((m) => ({ vendorWorkbookId: wb!.id, userId: m.userId, assignedBy: actor.id })))
            .onConflictDoNothing()
            .returning({ id: vendorWorkbookUsers.id });
          granted = added.length;
        }
        if (granted) {
          await recordActivity(tx, {
            actorUserId: actor.id,
            actorRole: actor.role,
            action: 'assignment.users_granted',
            entityType: 'vendor_workbook',
            entityId: wb!.id,
            vendorId: vendor.id,
            masterWorkbookId: masterId,
            vendorWorkbookId: wb!.id,
            metadata: { workbookCode: wb!.code, emails: grants.map((m) => m.email) },
            ...meta,
          });
        }
        const have = new Set((await tx.select({ id: vendorSheets.masterSheetId }).from(vendorSheets).where(eq(vendorSheets.vendorWorkbookId, wb!.id))).map((r) => r.id));
        const missing = sheets.filter((s) => !have.has(s.id));
        if (missing.length) await tx.insert(vendorSheets).values(missing.map((s) => ({ vendorWorkbookId: wb!.id, masterWorkbookId: masterId, masterSheetId: s.id })));
        results.push({ vendorId: vendor.id, outcome, workbookCode: wb!.code, sheetsAdded: missing.length });
        if (outcome !== 'unchanged' || missing.length) {
          await recordActivity(tx, {
            actorUserId: actor.id,
            actorRole: actor.role,
            action: outcome === 'unchanged' ? 'assignment.synced' : `assignment.${outcome}`,
            entityType: 'vendor_workbook',
            entityId: wb!.id,
            vendorId: vendor.id,
            masterWorkbookId: masterId,
            vendorWorkbookId: wb!.id,
            metadata: { workbookCode: wb!.code, sheetsAdded: missing.length },
            ...meta,
          });
        }
      }
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('Another assignment changed these workbooks at the same time. Reload and try again.');
    throw err;
  }
  // The vendors' own column is ready as soon as the workbook is assigned (added once; never blocks the assignment).
  try {
    for (const vendorId of vendorIds) await ensureReviewColumn(db, actor, masterId, meta, 'vendor', 'missing', vendorId);
  } catch {
    /* the Admin can still add the column with the button */
  }
  return { ...(await getAssignments(db, masterId)), results };
}

/** Every workbook generated for one vendor (all master workbooks / categories), newest assignment first. */
export async function listVendorWorkbooks(db: Database, vendorId: string): Promise<VendorWorkbookRow[]> {
  const rows = await db
    .select({
      vendorWorkbookId: vendorWorkbooks.id,
      workbookCode: vendorWorkbooks.code,
      workbookStatus: vendorWorkbooks.status,
      lastActivityAt: vendorWorkbooks.lastActivityAt,
      assignmentStatus: vendorAssignments.status,
      assignedAt: vendorAssignments.assignedAt,
      masterWorkbookId: masterWorkbooks.id,
      masterName: masterWorkbooks.name,
      masterStatus: masterWorkbooks.status,
      categoryCode: procurementCategories.code,
      categoryName: procurementCategories.name,
    })
    .from(vendorWorkbooks)
    .innerJoin(vendorAssignments, eq(vendorAssignments.id, vendorWorkbooks.assignmentId))
    .innerJoin(masterWorkbooks, eq(masterWorkbooks.id, vendorWorkbooks.masterWorkbookId))
    .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
    .where(eq(vendorWorkbooks.vendorId, vendorId))
    .orderBy(desc(vendorAssignments.assignedAt))
    .limit(500);
  const ids = rows.map((r) => r.vendorWorkbookId);
  const sheetCounts = new Map<string, number>();
  const latest = new Map<string, VendorWorkbookRow['submission']>();
  if (ids.length) {
    const counts = await db
      .select({ id: vendorSheets.vendorWorkbookId, n: sql<number>`count(*)::int` })
      .from(vendorSheets)
      .where(and(inArray(vendorSheets.vendorWorkbookId, ids), isNull(vendorSheets.archivedAt)))
      .groupBy(vendorSheets.vendorWorkbookId);
    for (const c of counts) sheetCounts.set(c.id, c.n);
    const subs = await db.select().from(submissions).where(inArray(submissions.vendorWorkbookId, ids)).orderBy(desc(submissions.roundNumber));
    for (const s of subs) {
      if (latest.has(s.vendorWorkbookId)) continue;
      latest.set(s.vendorWorkbookId, { round: s.roundNumber, status: s.status, submittedAt: s.submittedAt.toISOString(), reviewedAt: s.reviewedAt?.toISOString() ?? null });
    }
  }
  return rows.map((r) => ({
    vendorWorkbookId: r.vendorWorkbookId,
    workbookCode: r.workbookCode,
    fileName: `${r.workbookCode}.xlsx`,
    workbookStatus: r.workbookStatus,
    assignmentStatus: r.assignmentStatus,
    masterWorkbookId: r.masterWorkbookId,
    masterName: r.masterName,
    masterStatus: r.masterStatus,
    categoryCode: r.categoryCode,
    categoryName: r.categoryName,
    lastActivityAt: r.lastActivityAt?.toISOString() ?? null,
    assignedAt: r.assignedAt.toISOString(),
    sheetCount: sheetCounts.get(r.vendorWorkbookId) ?? 0,
    submission: latest.get(r.vendorWorkbookId) ?? null,
  }));
}

/**
 * After a category code or vendor code is corrected, renames the affected vendor workbooks
 * (<category code>_<vendor code>[_n]) so the corrected code is carried through. Links use ids, so nothing breaks.
 */
export async function syncVendorWorkbookCodes(db: Database, scope: { categoryId?: string; vendorId?: string }): Promise<number> {
  const conds = [];
  if (scope.categoryId) conds.push(eq(masterWorkbooks.categoryId, scope.categoryId));
  if (scope.vendorId) conds.push(eq(vendorWorkbooks.vendorId, scope.vendorId));
  if (!conds.length) return 0;
  const rows = await db
    .select({ id: vendorWorkbooks.id, code: vendorWorkbooks.code, catCode: procurementCategories.code, vendorCode: vendors.code })
    .from(vendorWorkbooks)
    .innerJoin(masterWorkbooks, eq(masterWorkbooks.id, vendorWorkbooks.masterWorkbookId))
    .innerJoin(procurementCategories, eq(procurementCategories.id, masterWorkbooks.categoryId))
    .innerJoin(vendors, eq(vendors.id, vendorWorkbooks.vendorId))
    .where(and(...conds));
  let renamed = 0;
  for (const r of rows) {
    const base = buildVendorWorkbookCode(r.catCode, r.vendorCode);
    if (r.code.toLowerCase() === base.toLowerCase() || new RegExp(`^${base}_\\d+$`, 'i').test(r.code)) continue;
    const code = await freeCode(db, r.catCode, r.vendorCode, r.id);
    await db.update(vendorWorkbooks).set({ code, name: code }).where(eq(vendorWorkbooks.id, r.id));
    renamed++;
  }
  return renamed;
}

/** Replaces the Cc list of one assignment (vendor + master workbook). Audited. */
export async function setAssignmentCc(db: Database, assignmentId: string, ccEmails: string[], actor: SessionUser, meta: AuditMeta): Promise<{ ccEmails: string[] }> {
  const unique = [...new Set(ccEmails)];
  const [row] = await db.update(vendorAssignments).set({ ccEmails: unique, updatedAt: new Date() }).where(eq(vendorAssignments.id, assignmentId)).returning({ id: vendorAssignments.id, masterWorkbookId: vendorAssignments.masterWorkbookId });
  if (!row) throw notFound();
  await recordActivity(db, { actorUserId: actor.id, actorRole: actor.role, action: 'assignment.cc_updated', entityType: 'vendor_assignment', entityId: assignmentId, masterWorkbookId: row.masterWorkbookId, metadata: { count: unique.length }, ...meta });
  return { ccEmails: unique };
}

/**
 * Replaces who may open one vendor workbook (by assignment). Only active accounts of that vendor can be listed. Audited.
 * Removing the last person un-assigns the vendor (as revokeAssignment does: the workbook and its data are kept); adding a person to an
 * un-assigned vendor assigns it again.
 */
export async function setAssignmentUsers(db: Database, assignmentId: string, userIds: string[], actor: SessionUser, meta: AuditMeta): Promise<{ users: AssignableUser[]; assignmentStatus: 'ACTIVE' | 'REVOKED' }> {
  const wanted = [...new Set(userIds)];
  const [wb] = await db
    .select({ id: vendorWorkbooks.id, code: vendorWorkbooks.code, vendorId: vendorWorkbooks.vendorId, masterWorkbookId: vendorWorkbooks.masterWorkbookId })
    .from(vendorWorkbooks)
    .where(eq(vendorWorkbooks.assignmentId, assignmentId))
    .limit(1);
  if (!wb) throw notFound();
  const [vendor] = await db.select({ code: vendors.code }).from(vendors).where(eq(vendors.id, wb.vendorId)).limit(1);
  assertTestCodeForChange(vendor?.code ?? '', 'vendor');
  const members = wanted.length
    ? await db
        .select({ userId: vendorMembers.userId, isActive: users.isActive, email: users.email })
        .from(vendorMembers)
        .innerJoin(users, eq(users.id, vendorMembers.userId))
        .where(and(inArray(vendorMembers.userId, wanted), eq(vendorMembers.vendorId, wb.vendorId)))
    : [];
  if (members.length !== wanted.length) throw validationFailed([{ path: 'userIds', message: 'Each user must belong to this vendor' }]);
  const before = new Set((await db.select({ u: vendorWorkbookUsers.userId }).from(vendorWorkbookUsers).where(eq(vendorWorkbookUsers.vendorWorkbookId, wb.id))).map((r) => r.u));
  const disabled = members.filter((m) => !m.isActive && !before.has(m.userId));
  if (disabled.length) throw validationFailed([{ path: 'userIds', message: `These users are deactivated: ${disabled.map((m) => m.email).join(', ')}` }]);
  const wasRevoked = (await assignmentFlags(db, assignmentId)).revoked;
  await db.transaction(async (tx) => {
    await tx.delete(vendorWorkbookUsers).where(eq(vendorWorkbookUsers.vendorWorkbookId, wb.id));
    if (!wanted.length) await revokeAssignment(tx, assignmentId, actor, meta);
    else if (wasRevoked) {
      await tx
        .update(vendorAssignments)
        .set({ status: 'ACTIVE', revokedAt: null, revokedBy: null, assignedBy: actor.id, assignedAt: new Date(), updatedAt: new Date() })
        .where(eq(vendorAssignments.id, assignmentId));
    }
    if (wanted.length) await tx.insert(vendorWorkbookUsers).values(wanted.map((userId) => ({ vendorWorkbookId: wb.id, userId, assignedBy: actor.id })));
  });
  const now = new Set(wanted);
  const added = members.filter((m) => !before.has(m.userId)).map((m) => m.email);
  const removedIds = [...before].filter((id) => !now.has(id));
  if (added.length || removedIds.length) {
    await recordActivity(db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'assignment.users_updated',
      entityType: 'vendor_workbook',
      entityId: wb.id,
      vendorId: wb.vendorId,
      masterWorkbookId: wb.masterWorkbookId,
      vendorWorkbookId: wb.id,
      metadata: { workbookCode: wb.code, added, removed: removedIds.length },
      ...meta,
    });
  }
  return { users: (await usersOfWorkbooks(db, [wb.id])).get(wb.id) ?? [], assignmentStatus: wanted.length ? 'ACTIVE' : 'REVOKED' };
}

async function loadAssignmentForChange(db: Database, assignmentId: string) {
  const [row] = await db
    .select({ id: vendorAssignments.id, status: vendorAssignments.status, masterWorkbookId: vendorAssignments.masterWorkbookId, vendorId: vendorAssignments.vendorId, vendorCode: vendors.code, vendorName: vendors.name })
    .from(vendorAssignments)
    .innerJoin(vendors, eq(vendors.id, vendorAssignments.vendorId))
    .where(eq(vendorAssignments.id, assignmentId))
    .limit(1);
  if (!row) throw notFound();
  assertTestCodeForChange(row.vendorCode, 'vendor');
  return row;
}

/**
 * Freezes (or un-freezes) one vendor's allotment: the vendor still sees the workbook but cannot edit or submit it any more.
 * Needs migration 0013 (frozen_at). Audited.
 */
export async function setAssignmentFrozen(db: Database, assignmentId: string, frozen: boolean, actor: SessionUser, meta: AuditMeta): Promise<{ frozen: boolean }> {
  const a = await loadAssignmentForChange(db, assignmentId);
  if (a.status !== 'ACTIVE') throw conflict('This vendor is no longer assigned to the workbook.');
  if ((await assignmentFlags(db, assignmentId)).frozen === frozen) return { frozen };
  await db
    .update(vendorAssignments)
    .set({ frozenAt: frozen ? new Date() : null, frozenBy: frozen ? actor.id : null, updatedAt: new Date() })
    .where(eq(vendorAssignments.id, assignmentId));
  await recordActivity(db, { actorUserId: actor.id, actorRole: actor.role, action: frozen ? 'assignment.frozen' : 'assignment.unfrozen', entityType: 'vendor_assignment', entityId: assignmentId, masterWorkbookId: a.masterWorkbookId, metadata: { vendor: a.vendorCode }, ...meta });
  return { frozen };
}

/**
 * Removes one vendor from a master workbook ("delete" in the Admin's screen): the vendor loses access at once, but the vendor
 * workbook, its data and the audit trail are kept and the vendor can be assigned again. Audited.
 */
export async function revokeAssignment(db: Database, assignmentId: string, actor: SessionUser, meta: AuditMeta): Promise<{ status: 'REVOKED' }> {
  const a = await loadAssignmentForChange(db, assignmentId);
  if (a.status === 'REVOKED') return { status: 'REVOKED' };
  const wasFrozen = (await assignmentFlags(db, assignmentId)).frozen;
  await db
    .update(vendorAssignments)
    .set({ status: 'REVOKED', revokedAt: new Date(), revokedBy: actor.id, updatedAt: new Date(), ...(wasFrozen ? { frozenAt: null, frozenBy: null } : {}) })
    .where(eq(vendorAssignments.id, assignmentId));
  await recordActivity(db, { actorUserId: actor.id, actorRole: actor.role, action: 'assignment.revoked', entityType: 'vendor_assignment', entityId: assignmentId, masterWorkbookId: a.masterWorkbookId, metadata: { vendor: a.vendorCode }, ...meta });
  return { status: 'REVOKED' };
}
