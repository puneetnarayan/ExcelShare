import { and, eq, ne, sql } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { assertTestCodeForChange } from '../config/test-records.js';
import type { Database } from '../db/client.js';
import { masterWorkbooks, procurementCategories, users, vendorMembers, vendors } from '../db/schema/index.js';
import { conflict, notFound, validationFailed } from '../http/errors.js';
import { recordActivity } from './audit.js';
import type { AuditMeta } from './admin.js';

type Kind = 'workbook' | 'vendor' | 'category';
const LABEL: Record<Kind, string> = { workbook: 'workbook', vendor: 'vendor', category: 'package' };

/**
 * Permanently deletes an ARCHIVED item and everything under it (the database functions purge_* do the work
 * in one transaction and refuse anything that is not archived). The Admin must type the item's code.
 */
async function purge(db: Database, kind: Kind, id: string, confirm: string, actor: SessionUser, meta: AuditMeta) {
  const rows =
    kind === 'workbook'
      ? await db.select({ code: masterWorkbooks.code, name: masterWorkbooks.name, status: masterWorkbooks.status }).from(masterWorkbooks).where(eq(masterWorkbooks.id, id)).limit(1)
      : kind === 'vendor'
        ? await db.select({ code: vendors.code, name: vendors.name, status: vendors.status }).from(vendors).where(eq(vendors.id, id)).limit(1)
        : await db.select({ code: procurementCategories.code, name: procurementCategories.name, status: procurementCategories.status }).from(procurementCategories).where(eq(procurementCategories.id, id)).limit(1);
  const row = rows[0];
  if (!row) throw notFound(`${LABEL[kind][0]!.toUpperCase()}${LABEL[kind].slice(1)} not found`);
  assertTestCodeForChange(row.code, kind);
  if (row.status !== 'ARCHIVED') throw conflict(`Archive this ${LABEL[kind]} first. Only archived items can be deleted permanently.`);
  if (confirm.trim().toLowerCase() !== row.code.toLowerCase()) {
    throw validationFailed([{ path: 'confirm', message: `Type the code ${row.code} to confirm.` }]);
  }
  const fn = kind === 'workbook' ? 'purge_master_workbook' : kind === 'vendor' ? 'purge_vendor' : 'purge_category';
  await db.execute(sql`select ${sql.raw(fn)}(${id}::uuid)`);
  // Written after the purge so the entry itself is not removed with the item (no foreign keys to the deleted rows).
  await recordActivity(db, {
    actorUserId: actor.id,
    actorRole: actor.role,
    ...meta,
    action: `${kind === 'workbook' ? 'master_workbook' : kind === 'vendor' ? 'vendor' : 'category'}.purged`,
    entityType: kind === 'workbook' ? 'master_workbook' : kind === 'vendor' ? 'vendor' : 'procurement_category',
    entityId: id,
    metadata: { code: row.code, name: row.name },
  });
  return { deleted: true as const, code: row.code, name: row.name };
}

export const purgeWorkbook = (db: Database, id: string, confirm: string, actor: SessionUser, meta: AuditMeta) => purge(db, 'workbook', id, confirm, actor, meta);
export const purgeVendor = (db: Database, id: string, confirm: string, actor: SessionUser, meta: AuditMeta) => purge(db, 'vendor', id, confirm, actor, meta);
export const purgeCategory = (db: Database, id: string, confirm: string, actor: SessionUser, meta: AuditMeta) => purge(db, 'category', id, confirm, actor, meta);

/** Vendor users the Admin has deleted (deactivated): they wait in Archived until restored or deleted permanently. */
export async function listArchivedUsers(db: Database) {
  return db
    .select({ id: users.id, email: users.email, displayName: users.displayName, vendorId: vendorMembers.vendorId, vendorCode: vendors.code, vendorName: vendors.name })
    .from(users)
    .leftJoin(vendorMembers, eq(vendorMembers.userId, users.id))
    .leftJoin(vendors, eq(vendors.id, vendorMembers.vendorId))
    .where(and(eq(users.isActive, false), ne(users.role, 'ADMIN')))
    .orderBy(users.email);
}

/** Removes one user account: every column that points at it is cleared (set empty where allowed, otherwise that row is removed). */
export async function eraseUser(tx: Parameters<Parameters<Database['transaction']>[0]>[0], id: string): Promise<void> {
  await tx.execute(sql`select set_config('app.audit_purge', 'on', true)`);
  const refs = (await tx.execute(sql`
    select c.conrelid::regclass::text as tbl, a.attname as col, a.attnotnull as notnull
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'users'::regclass and array_length(c.conkey, 1) = 1`)) as unknown as { rows: { tbl: string; col: string; notnull: boolean }[] };
  for (const r of refs.rows) {
    const t = sql.raw(r.tbl);
    const col = sql.raw(`"${r.col}"`);
    // The audit tables cannot be updated, only purged, so their rows about this user are removed.
    if (r.notnull || r.tbl === 'activity_logs' || r.tbl === 'cell_change_history') await tx.execute(sql`delete from ${t} where ${col} = ${id}::uuid`);
    else await tx.execute(sql`update ${t} set ${col} = null where ${col} = ${id}::uuid`);
  }
  await tx.execute(sql`delete from vendor_members where user_id = ${id}::uuid`);
  await tx.execute(sql`delete from users where id = ${id}::uuid`);
  await tx.execute(sql`select set_config('app.audit_purge', 'off', true)`);
}

/**
 * Permanently deletes one archived (deactivated) vendor user and nothing else: the vendor and its workbooks stay.
 * Every column that points at the user is cleared (set empty where allowed, otherwise that row is removed),
 * so the delete cannot be blocked by history. The Admin must type the user's e-mail.
 */
export async function purgeVendorUser(db: Database, id: string, confirm: string, actor: SessionUser, meta: AuditMeta) {
  const [row] = await db
    .select({ email: users.email, displayName: users.displayName, isActive: users.isActive, role: users.role, vendorCode: vendors.code })
    .from(users)
    .leftJoin(vendorMembers, eq(vendorMembers.userId, users.id))
    .leftJoin(vendors, eq(vendors.id, vendorMembers.vendorId))
    .where(eq(users.id, id))
    .limit(1);
  if (!row || row.role === 'ADMIN') throw notFound('User not found');
  if (row.vendorCode) assertTestCodeForChange(row.vendorCode, 'vendor');
  if (row.isActive) throw conflict('Delete the user first (it moves to Archived). Only archived users can be deleted permanently.');
  if (confirm.trim().toLowerCase() !== row.email.toLowerCase()) {
    throw validationFailed([{ path: 'confirm', message: `Type the e-mail ${row.email} to confirm.` }]);
  }
  await db.transaction((tx) => eraseUser(tx, id));
  await recordActivity(db, {
    actorUserId: actor.id,
    actorRole: actor.role,
    ...meta,
    action: 'user.purged',
    entityType: 'user',
    entityId: id,
    metadata: { email: row.email },
  });
  return { deleted: true as const, code: row.email, name: row.displayName };
}
