import { eq, sql } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { assertTestCodeForChange } from '../config/test-records.js';
import type { Database } from '../db/client.js';
import { masterWorkbooks, procurementCategories, vendors } from '../db/schema/index.js';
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
