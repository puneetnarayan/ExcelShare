import { and, eq, isNull, sql } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { Database } from '../db/client.js';
import { masterSheets, vendorSheets, vendorWorkbooks } from '../db/schema/index.js';
import { notFound } from '../http/errors.js';
import type { AuditMeta } from './admin.js';
import { asDb, audit, lockWorkbook } from './master-workbooks.js';

/*
 * Extra worksheets: sheets that one vendor sent back in addition to the master's worksheets. The Admin drops the vendor's Excel
 * file in Flow, ticks the sheets to keep, and each one is added at the END of THAT vendor's workbook only.
 *
 * An extra worksheet is stored as a master worksheet flagged with `extra_for_vendor_workbook_id` plus the vendor_sheets row that
 * connects it to the one vendor workbook. The browser then fills it with the ordinary worksheet save and picture upload, so values,
 * formulas, formatting, merges, widths and pictures all follow the same path as an imported master worksheet. The flag keeps it out
 * of the master (its sheet list, versions, comparison, change history) and away from the other vendors. No locks and no Admin /
 * vendor comment columns are ever added; the browser sends every column as a vendor column, so both sides can write in it.
 */

/** "Price" -> "Price (2)" when the master workbook already has an active worksheet of that name (extras of other vendors count too). */
export function uniqueSheetName(wanted: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const base = wanted.trim().slice(0, 100) || 'Sheet';
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; n < 1000; n++) {
    const suffix = ` (${n})`;
    const name = `${base.slice(0, 100 - suffix.length)}${suffix}`;
    if (!used.has(name.toLowerCase())) return name;
  }
  return `${base.slice(0, 90)} (${Date.now() % 100000})`;
}

export async function createExtraSheet(db: Database, vendorWorkbookId: string, input: { name: string }, actor: SessionUser, meta: AuditMeta): Promise<{ sheetId: string; name: string }> {
  const [vw] = await db.select().from(vendorWorkbooks).where(eq(vendorWorkbooks.id, vendorWorkbookId)).limit(1);
  if (!vw) throw notFound('Vendor workbook not found');
  return db.transaction(async (tx) => {
    const wb = await lockWorkbook(asDb(tx), vw.masterWorkbookId);
    const existing = await tx
      .select({ name: masterSheets.name, position: masterSheets.position })
      .from(masterSheets)
      .where(and(eq(masterSheets.masterWorkbookId, wb.id), isNull(masterSheets.archivedAt)));
    const renamed = await tx.select({ name: vendorSheets.name }).from(vendorSheets).where(and(eq(vendorSheets.vendorWorkbookId, vw.id), isNull(vendorSheets.archivedAt)));
    const name = uniqueSheetName(input.name, [...existing.map((e) => e.name), ...renamed.flatMap((r) => (r.name ? [r.name] : []))]);
    const maxPos = existing.reduce((m, e) => Math.max(m, e.position), -1);
    const [sheet] = await tx
      .insert(masterSheets)
      .values({
        masterWorkbookId: wb.id,
        name,
        position: maxPos + 1,
        // Not part of any master version: the master never publishes it.
        introducedVersion: Math.max(wb.currentVersion, 1),
        extraForVendorWorkbookId: vw.id,
      })
      .returning({ id: masterSheets.id });
    await tx.insert(vendorSheets).values({ vendorWorkbookId: vw.id, masterWorkbookId: wb.id, masterSheetId: sheet!.id });
    await tx.update(vendorWorkbooks).set({ updatedAt: sql`now()` }).where(eq(vendorWorkbooks.id, vw.id));
    await audit(asDb(tx), actor, meta, {
      action: 'vendor_sheet.extra_added',
      entityType: 'master_sheet',
      entityId: sheet!.id,
      masterWorkbookId: wb.id,
      vendorId: vw.vendorId,
      vendorWorkbookId: vw.id,
      metadata: { name, requestedName: input.name },
    });
    return { sheetId: sheet!.id, name };
  });
}
