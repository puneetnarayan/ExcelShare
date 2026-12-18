import { and, asc, eq, sql } from 'drizzle-orm';
import { stampText } from '../../shared/stamp.js';
import { vendorize } from '../../shared/vendor-name.js';
import { getSettings } from './settings.js';
import type { DocColumn, DocRow } from '../../shared/sheet-document.js';
import type { Database } from '../db/client.js';
import { submissions, vendorResponses, vendorWorkbooks, vendors } from '../db/schema/index.js';

/** A saved column title (older versions stored the drawn heading as an answer) is not work: it must not move any date. */
const notHeadingEcho = sql`coalesce(${vendorResponses.value}->>'v', '') !~ E'^[^\\n]{1,80}\\ndt:'`;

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
  const [byCol, byRow, subs, vendorRow] = await Promise.all([
    db
      .select({ id: vendorResponses.masterColumnId, at: sql<string>`max(${vendorResponses.updatedAt})` })
      .from(vendorResponses)
      .where(and(eq(vendorResponses.vendorSheetId, vendorSheetId), notHeadingEcho))
      .groupBy(vendorResponses.masterColumnId),
    db
      .select({ id: vendorResponses.masterRowId, at: sql<string>`max(${vendorResponses.updatedAt})` })
      .from(vendorResponses)
      .where(and(eq(vendorResponses.vendorSheetId, vendorSheetId), notHeadingEcho))
      .groupBy(vendorResponses.masterRowId),
    db.select({ at: submissions.submittedAt, madeAt: submissions.createdAt, reviewedAt: submissions.reviewedAt, reopenedAt: submissions.reopenedAt }).from(submissions).where(eq(submissions.vendorWorkbookId, vendorWorkbookId)).orderBy(asc(submissions.roundNumber)),
    db.select({ name: vendors.name }).from(vendorWorkbooks).innerJoin(vendors, eq(vendors.id, vendorWorkbooks.vendorId)).where(eq(vendorWorkbooks.id, vendorWorkbookId)).limit(1),
  ]);
  const vendorName = vendorRow[0]?.name ?? '';
  // A submission has two times: when it was MADE (used to tell which submission carried a piece of work) and the date it SHOWS
  // (the date the Admin typed when importing a returned Excel file, which can be days before the import wrote the answers).
  const submitMade = subs.map((s) => ({ made: s.madeAt.getTime(), shown: s.at.getTime() }));
  const submitDate = (from: number): number | undefined => submitMade.find((s) => s.made >= from)?.shown;
  const reviewTimes = subs.flatMap((s) => { const t = (s.reopenedAt ?? s.reviewedAt)?.getTime(); return t === undefined ? [] : [t]; }).sort((a, b) => a - b);
  const masterAt = new Map(columns.map((c) => [c.id, c.changedAt ? new Date(c.changedAt).getTime() : 0]));
  // An added column's date is looked up from when the column was CREATED: its "changed at" also moves when the column is shifted or restyled
  // (for example when a later column is added), which used to push it past the submission / decision and leave the date empty.
  const addedAt = new Map(columns.map((c) => [c.id, c.addedAt ? new Date(c.addedAt).getTime() : null]));
  const apply = <T extends Dated & { id: string }>(item: T, work: Map<string, number>): T => {
    const w = work.get(item.id);
    const master = item.changedAt ? new Date(item.changedAt).getTime() : 0;
    if (w === undefined || w < master) return item;
    const submittedAt = submitDate(w);
    return submittedAt !== undefined ? { ...item, changedAt: new Date(submittedAt).toISOString(), changedKind: 'submitted' } : { ...item, changedAt: new Date(w).toISOString(), changedKind: 'changed' };
  };
  const colWork = new Map(byCol.map((r) => [r.id, new Date(r.at).getTime()]));
  const rowWork = new Map(byRow.map((r) => [r.id, new Date(r.at).getTime()]));
  // A vendor comment column's "{{date}}" is the date this vendor SUBMITTED their comments in it (the first submission after the column was added when nothing is written in it; empty until then), so a
  // column added later gets its own, later date while earlier columns keep the date they were submitted on.
  const settings = await getSettings(db);
  const withHeaderDate = <T extends DocColumn & Dated>(c: T): T => {
    if (!/\{\{\s*date\s*\}\}/i.test(c.header) || !(c.vendorComment || c.adminReview)) return c;
    let at: number | undefined;
    if (c.adminReview) {
      // An Admin column's date: when the Admin approved / asked for changes after the column was added.
      // Written in the column: the decision that followed it; before any decision the date is simply when it was last written (so a file downloaded before approval has it too).
      const added = addedAt.get(c.id) ?? masterAt.get(c.id) ?? 0;
      const written = colWork.get(c.id);
      at = reviewTimes.find((t) => t >= Math.max(written ?? 0, added)) ?? (written !== undefined && written >= added ? written : reviewTimes.find((t) => t >= added));
    } else {
      // Written in the column: the submission that carried it. Nothing written: the first submission after the column was added.
      const written = colWork.get(c.id);
      const added = addedAt.get(c.id) ?? (c.changedAt ? new Date(c.changedAt).getTime() : 0);
      // Text saved after the last submission (a late edit, or the Admin working in the vendor's file) must not blank the date: fall back to
      // the first submission made after the column was added.
      // Written but not yet submitted: the date is when it was written, so it shows straight away (it becomes the submission date once submitted).
      at = submitDate(Math.max(written ?? 0, added)) ?? (written !== undefined && written >= added ? written : submitDate(added));
    }
    const date = at !== undefined ? stampText(new Date(at), settings) : '';
    const header = c.header.replace(/\{\{\s*date\s*\}\}/gi, date).replace(/\s+$/, '');
    // The heading of a vendor's comment column names the vendor: "Vendor comment" becomes "Alfeni comment".
    return { ...c, header: c.vendorComment ? vendorize(header, vendorName) : header };
  };
  return { columns: columns.map((c) => withHeaderDate(apply(c, colWork))), rows: rows.map((r) => apply(r, rowWork)) };
}
