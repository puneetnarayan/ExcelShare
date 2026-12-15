import { desc, eq, sql, type SQL } from 'drizzle-orm';
import { getExcelProtection } from './excel-password.js';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { formatDateTime } from '../../shared/format-datetime.js';
import { buildWorkbookXlsx } from '../../src/lib/export/xlsx.js';
import type { ExportSheet } from '../../src/lib/export/types.js';
import type { Database } from '../db/client.js';
import { orUntilMigrated } from '../db/tolerant.js';
import { submissions, vendorAssignments, vendorWorkbooks, vendors } from '../db/schema/index.js';
import { conflict } from '../http/errors.js';
import { sendDirect } from './notifications.js';
import { workbookRecipients } from './recipients.js';
import { getVendorSheetDocument, getVendorWorkbook, listSheetsFor } from './vendor-sheets.js';

export interface SubmissionCopyResult {
  result: 'sent' | 'duplicate' | 'failed' | 'skipped';
  to: string[];
  cc: string[];
  fileName: string;
  error?: string;
}

const safeName = (s: string) => s.replace(/[^A-Za-z0-9_.-]+/g, '_');

/**
 * E-mails the vendor's own Excel file of a SUBMITTED workbook: To = the vendor's configured e-mail, Cc = the
 * assignment's Cc list. The file is built on the server from the saved data (never uploaded by the browser), so
 * the attachment always matches what was submitted. A repeat within the same minute is suppressed.
 */
export async function emailSubmissionCopy(db: Database, user: SessionUser, vendorWorkbookId: string, env: NodeJS.ProcessEnv = process.env, now: Date = new Date(), opts: { self?: boolean } = {}): Promise<SubmissionCopyResult> {
  const wb = await getVendorWorkbook(db, user, vendorWorkbookId); // 404 if this user may not see it
  const [last] = await db.select().from(submissions).where(eq(submissions.vendorWorkbookId, wb.id)).orderBy(desc(submissions.roundNumber)).limit(1);
  if (!last && !opts.self) throw conflict('Submit the workbook first; only a submitted workbook can be e-mailed.');
  const targetWith = (cc: SQL<string[]> | typeof vendorAssignments.ccEmails) =>
    db
    .select({ to: vendors.contactEmail, cc, vendorName: vendors.name })
    .from(vendorWorkbooks)
    .innerJoin(vendors, eq(vendors.id, vendorWorkbooks.vendorId))
    .innerJoin(vendorAssignments, eq(vendorAssignments.id, vendorWorkbooks.assignmentId))
    .where(eq(vendorWorkbooks.id, wb.id))
    .limit(1);
  const [target] = await orUntilMigrated(
    () => targetWith(vendorAssignments.ccEmails),
    () => targetWith(sql<string[]>`'{}'::text[]`),
  );
  const fileName = `${safeName(wb.code)}_${formatDateTime(now).slice(0, 11)}.xlsx`;
  const recipients = opts.self ? [user.email] : await workbookRecipients(db, wb.id, target?.to ?? null);
  if (!opts.self && !recipients.length) throw conflict('No e-mail address is configured for this vendor. Ask the BHQ Admin to add one.');

  const sheets: ExportSheet[] = [];
  for (const s of await listSheetsFor(db, wb.id)) sheets.push((await getVendorSheetDocument(db, user, wb.id, s.id)) as unknown as ExportSheet);
  const excelProtection = await getExcelProtection(db, wb.id);
  const bytes = await buildWorkbookXlsx({ info: { title: wb.code, facts: [] }, sheets }, { infoSheet: false, protect: { canEdit: wb.canEdit, ...(excelProtection ? { hash: excelProtection } : {}) } });
  const sent = await sendDirect(
    db,
    {
      dedupeKey: opts.self ? `self-copy:${wb.id}:${user.id}:${Math.floor(now.getTime() / 60_000)}` : `submission-copy:${wb.id}:${last!.roundNumber}:${Math.floor(now.getTime() / 60_000)}`,
      type: 'SUBMISSION_COPY',
      subject: opts.self ? `${wb.code} - my Excel copy` : `${wb.code} - submitted workbook (Excel copy)`,
      heading: opts.self ? 'Your Excel copy' : 'Your submitted workbook',
      facts: [
        ['Vendor', target?.vendorName ?? ''],
        ['Workbook', wb.code],
        ...(last && !opts.self ? ([['Submission round', String(last.roundNumber)], ['Submitted at', formatDateTime(last.submittedAt, env.NOTIFICATION_TIMEZONE?.trim() || 'Asia/Kolkata')]] as [string, string][]) : []),
        ...(opts.self ? ([['Status', wb.status.replace('_', ' ').toLowerCase()]] as [string, string][]) : []),
        ['Sent by', user.displayName && user.displayName !== user.email ? `${user.displayName} <${user.email}>` : user.email],
      ],
      note: 'The Excel file is attached.',
      to: recipients,
      cc: opts.self ? [] : (target?.cc ?? []),
      attachments: [{ filename: fileName, content: Buffer.from(bytes) }],
      vendorWorkbookId: wb.id,
    },
    env,
  );
  return { ...sent, fileName };
}
