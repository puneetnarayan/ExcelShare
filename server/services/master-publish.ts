import { workbookRecipients } from './recipients.js';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { effectiveCellAccess } from '../../shared/sheet-document.js';
import { formatDateTime } from '../../shared/format-datetime.js';
import type { Database } from '../db/client.js';
import { orUntilMigrated } from '../db/tolerant.js';
import { masterWorkbooks, schemaVersions, vendorAssignments, vendorWorkbooks, vendors } from '../db/schema/index.js';
import { netChangesSince, publishedAtOf, type CellChange } from './master-changes.js';
import { appBaseUrl, sendDirect } from './notifications.js';
import { getSheetDocument } from './sheet-document.js';

export interface DescribedChange {
  sheetId: string;
  sheetName: string;
  rowNumber: number;
  column: string;
  oldText: string;
  newText: string;
  /** What a vendor may see: false when the column/row/cell is hidden from vendors. */
  vendorVisible: boolean;
}

const MAX_FACTS = 40;
const text = (v: unknown, f: string | null) => (f ? `=${f.replace(/^=/, '')}` : v === null || v === undefined || v === '' ? '(empty)' : String(v)).slice(0, 120);

/** Resolves ids to the names an Admin or vendor knows: sheet, row number, column header, old and new content. */
export async function describeChanges(db: Database, changes: CellChange[]): Promise<DescribedChange[]> {
  const docs = new Map<string, Awaited<ReturnType<typeof getSheetDocument>>>();
  const out: DescribedChange[] = [];
  for (const ch of changes) {
    let doc = docs.get(ch.sheetId);
    if (!doc) {
      doc = await getSheetDocument(db, ch.sheetId);
      docs.set(ch.sheetId, doc);
    }
    const r = doc.rows.findIndex((x) => x.id === ch.rowId);
    const c = doc.columns.findIndex((x) => x.id === ch.columnId);
    if (r < 0 || c < 0) continue; // archived row/column
    const cell = doc.cells.find((x) => x.r === r && x.c === c);
    out.push({
      sheetId: ch.sheetId,
      sheetName: doc.name,
      rowNumber: r + 1,
      column: doc.columns[c]!.header,
      oldText: text(ch.oldValue, ch.oldFormula),
      newText: text(ch.newValue, ch.newFormula),
      vendorVisible: effectiveCellAccess(doc.columns[c]!, doc.rows[r]!, cell?.p ?? null).visible,
    });
  }
  return out;
}

/** Called inside the publish transaction: records version N with the net changes since version N-1 (none for version 1). */
export async function recordVersion(db: Database, masterWorkbookId: string, version: number, publishedBy: string): Promise<DescribedChange[]> {
  const previous = version > 1 ? await publishedAtOf(db, masterWorkbookId, version - 1) : null;
  const changes = previous ? await describeChanges(db, await netChangesSince(db, masterWorkbookId, previous)) : [];
  await db.insert(schemaVersions).values({ masterWorkbookId, version, changeSummary: `${changes.length} cell change${changes.length === 1 ? '' : 's'}`, changeSet: changes, publishedBy }).onConflictDoNothing();
  return changes;
}

/** After commit: e-mails every connected vendor (To = contact, Cc = list) what changed. Never throws. */
export async function announceVersion(db: Database, masterWorkbookId: string, version: number, changes: DescribedChange[], env: NodeJS.ProcessEnv = process.env): Promise<{ sent: number; skipped: number }> {
  const result = { sent: 0, skipped: 0 };
  if (version <= 1 || changes.length === 0) return result;
  try {
    const [master] = await db.select({ name: masterWorkbooks.name, code: masterWorkbooks.code }).from(masterWorkbooks).where(eq(masterWorkbooks.id, masterWorkbookId)).limit(1);
    const rowsWith = (cc: SQL<string[]> | typeof vendorAssignments.ccEmails) =>
      db
      .select({ assignmentId: vendorAssignments.id, cc, to: vendors.contactEmail, vendorName: vendors.name, wbId: vendorWorkbooks.id, wbCode: vendorWorkbooks.code })
      .from(vendorAssignments)
      .innerJoin(vendors, eq(vendors.id, vendorAssignments.vendorId))
      .innerJoin(vendorWorkbooks, eq(vendorWorkbooks.assignmentId, vendorAssignments.id))
      .where(and(eq(vendorAssignments.masterWorkbookId, masterWorkbookId), eq(vendorAssignments.status, 'ACTIVE')));
    const rows = await orUntilMigrated(
      () => rowsWith(vendorAssignments.ccEmails),
      () => rowsWith(sql<string[]>`'{}'::text[]`),
    );
    const base = appBaseUrl(env);
    const tz = env.NOTIFICATION_TIMEZONE?.trim() || 'Asia/Kolkata';
    const visible = changes.filter((c) => c.vendorVisible);
    if (!visible.length) return result;
    const facts: [string, string][] = visible.slice(0, MAX_FACTS).map((c) => [`${c.sheetName} · row ${c.rowNumber} · ${c.column}`, `${c.oldText}  →  ${c.newText}`]);
    for (const r of rows) {
      const to = await workbookRecipients(db, r.wbId, r.to);
      if (!to.length) {
        result.skipped++;
        continue;
      }
      const sent = await sendDirect(
        db,
        {
          dedupeKey: `master-change:${masterWorkbookId}:v${version}:${r.assignmentId}`,
          type: 'MASTER_CHANGE',
          subject: `${r.wbCode} - the master workbook was updated (version ${version})`,
          heading: `${master?.name ?? 'The master workbook'} was updated`,
          facts: [['Workbook', r.wbCode], ['New version', `v${version}`], ['Published', formatDateTime(new Date(), tz)], ...facts],
          note: `${visible.length} cell${visible.length === 1 ? '' : 's'} changed since the data you were sent${visible.length > MAX_FACTS ? ` (the first ${MAX_FACTS} are listed)` : ''}. Changed cells are shown in bright yellow in your file.`,
          to,
          cc: r.cc,
          vendorWorkbookId: r.wbId,
          ...(base ? { href: `${base}/vendor/workbooks/${r.wbId}`, hrefLabel: 'Open my file' } : {}),
        },
        env,
      );
      if (sent.result === 'sent') result.sent++;
      else result.skipped++;
    }
  } catch (err) {
    console.error('[notify] master change announcement failed', err instanceof Error ? err.message.slice(0, 300) : 'unknown');
  }
  return result;
}
