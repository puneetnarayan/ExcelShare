import { asc, eq, sql } from 'drizzle-orm';
import type { DocColumn, DocRow } from '../../shared/sheet-document.js';
import type { Database } from '../db/client.js';
import { submissions, vendorResponses } from '../db/schema/index.js';

type Dated = { changedAt?: string | null; changedKind?: 'changed' | 'submitted' | null };

/**
 * Header dates for a vendor workbook. Starts from the master's own "changed on" date and lays this
 * vendor's work over it:
 *  - work (by the vendor or the Admin) newer than the master change -> that date;
 *  - if that work was handed in, the date becomes the SUBMISSION date (the first submission made at or
 *    after the last edit) and the kind is 'submitted'. Work after the last submission stays 'changed'.
 */
export async function overlayWorkDates<C extends DocColumn, R extends DocRow>(
  db: Database,
  vendorWorkbookId: string,
  vendorSheetId: string,
  columns: C[],
  rows: R[],
): Promise<{ columns: C[]; rows: R[] }> {
  const [byCol, byRow, subs] = await Promise.all([
    db
      .select({ id: vendorResponses.masterColumnId, at: sql<string>`max(${vendorResponses.updatedAt})` })
      .from(vendorResponses)
      .where(eq(vendorResponses.vendorSheetId, vendorSheetId))
      .groupBy(vendorResponses.masterColumnId),
    db
      .select({ id: vendorResponses.masterRowId, at: sql<string>`max(${vendorResponses.updatedAt})` })
      .from(vendorResponses)
      .where(eq(vendorResponses.vendorSheetId, vendorSheetId))
      .groupBy(vendorResponses.masterRowId),
    db.select({ at: submissions.submittedAt }).from(submissions).where(eq(submissions.vendorWorkbookId, vendorWorkbookId)).orderBy(asc(submissions.submittedAt)),
  ]);
  const submitTimes = subs.map((s) => s.at.getTime());
  const apply = <T extends Dated & { id: string }>(item: T, work: Map<string, number>): T => {
    const w = work.get(item.id);
    const master = item.changedAt ? new Date(item.changedAt).getTime() : 0;
    if (w === undefined || w < master) return item;
    const submittedAt = submitTimes.find((t) => t >= w);
    return submittedAt !== undefined ? { ...item, changedAt: new Date(submittedAt).toISOString(), changedKind: 'submitted' } : { ...item, changedAt: new Date(w).toISOString(), changedKind: 'changed' };
  };
  const colWork = new Map(byCol.map((r) => [r.id, new Date(r.at).getTime()]));
  const rowWork = new Map(byRow.map((r) => [r.id, new Date(r.at).getTime()]));
  return { columns: columns.map((c) => apply(c, colWork)), rows: rows.map((r) => apply(r, rowWork)) };
}
