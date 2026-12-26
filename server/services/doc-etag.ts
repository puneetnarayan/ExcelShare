import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { DOC_FORMAT } from './doc-format.js';

/**
 * Cheap "has this worksheet document changed?" check. The browser keeps the last document it received together with an ETag; on the next
 * open it asks the server, which computes this fingerprint with ONE small query (a few numbers, no cell data leaves the database) and
 * answers "304 unchanged" when it matches. Only when something changed is the whole document built and sent.
 *
 * The fingerprint covers every table a document is built from, plus the version of the code that builds documents (DOC_FORMAT: a release
 * that does not change that code keeps the saved copies). As a last safety net it also contains the current week.
 * Any failure (for example a table that a migration has not created yet) means "no fingerprint": the document is simply sent.
 */
const WEEK_MS = 7 * 86_400_000;

const num = (x: unknown) => (x === null || x === undefined ? '' : String(x));

type Raw = Record<string, unknown>;
async function one(db: Database, query: ReturnType<typeof sql>): Promise<string | null> {
  try {
    const res = (await db.execute(query)) as unknown as { rows?: Raw[] } & Raw[];
    const row = (res.rows ?? res)[0];
    return row ? Object.values(row).map(num).join('|') : null;
  } catch {
    return null;
  }
}

/** Rows / columns of version 0 were added to one vendor's workbook only: they are no change of the master.
 * Seven values (MASTER_VALUES below; none of them can hold a '|'): what the master worksheet (and everything the Admin's master editor shows) is built from. */
const masterPart = (sheetId: string | SQL) => sql`
  (select md5(coalesce(string_agg(s::text, ''), '')) from master_sheets s where s.id = ${sheetId}) as sheet,
  (select concat_ws(':', count(*), coalesce(sum(position), 0), max(updated_at), max(archived_at)) from master_columns where sheet_id = ${sheetId} and introduced_version > 0) as cols,
  (select concat_ws(':', count(*), coalesce(sum(position), 0), max(updated_at), max(archived_at)) from master_rows where sheet_id = ${sheetId} and introduced_version > 0) as rows,
  (select concat_ws(':', count(*), coalesce(sum(version), 0), max(updated_at)) from master_cells where sheet_id = ${sheetId}) as cells,
  (select md5(coalesce(string_agg(i::text, '' order by i.id), '')) from master_sheet_images i where i.master_sheet_id = ${sheetId}) as pics,
  (select concat_ws(':', count(*), max(created_at)) from cell_change_history h where h.sheet_id = ${sheetId} and h.scope = 'MASTER') as hist,
  (select md5(coalesce(string_agg(v::text, '' order by v.version), '')) from schema_versions v where v.master_workbook_id = (select master_workbook_id from master_sheets where id = ${sheetId})) as versions`;

export async function masterDocFingerprint(db: Database, sheetId: string): Promise<string | null> {
  return one(db, sql`select ${masterPart(sheetId)}`);
}

/** The same for every worksheet of a workbook at once: worksheet id -> the text `masterDocFingerprint` gives. Empty when it cannot be worked out. */
export async function masterDocFingerprints(db: Database, masterWorkbookId: string): Promise<Map<string, string>> {
  try {
    const res = (await db.execute(sql`select t.id as of_sheet, ${masterPart(sql`t.id`)} from master_sheets t where t.master_workbook_id = ${masterWorkbookId}`)) as unknown as { rows: Raw[] };
    return new Map(res.rows.map(({ of_sheet, ...rest }) => [String(of_sheet), Object.values(rest).map(num).join('|')]));
  } catch {
    return new Map();
  }
}

/** The same plus everything that makes up one vendor's copy (vendor workbook, assignment, answers, removals and additions of the whole workbook because formulas can read its other worksheets, submissions, history), and the Config settings and Admin accounts its dates and locked answers depend on. */
export async function vendorDocFingerprint(db: Database, vendorWorkbookId: string, masterSheetId: string): Promise<string | null> {
  return one(
    db,
    sql`select ${masterPart(masterSheetId)},
      (select md5(coalesce(string_agg(w::text, ''), '')) from vendor_workbooks w where w.id = ${vendorWorkbookId}) as wb,
      (select md5(coalesce(string_agg(a::text, ''), '')) from vendor_assignments a where a.id = (select assignment_id from vendor_workbooks where id = ${vendorWorkbookId})) as asg,
      (select md5(coalesce(string_agg(v::text, ''), '')) from vendors v where v.id = (select vendor_id from vendor_workbooks where id = ${vendorWorkbookId})) as vendor,
      (select md5(coalesce(string_agg(vs::text, '' order by vs.id), '')) from vendor_sheets vs where vs.vendor_workbook_id = ${vendorWorkbookId} and vs.master_sheet_id = ${masterSheetId}) as vsheet,
      (select concat_ws(':', count(*), coalesce(sum(r.version), 0), max(r.updated_at)) from vendor_responses r join vendor_sheets vs on vs.id = r.vendor_sheet_id where vs.vendor_workbook_id = ${vendorWorkbookId} and vs.master_sheet_id = ${masterSheetId}) as resp,
      (select concat_ws(':', count(*), max(created_at)) from vendor_workbook_removals where vendor_workbook_id = ${vendorWorkbookId}) as removals,
      (select concat_ws(':', count(*), max(seq)) from vendor_workbook_additions where vendor_workbook_id = ${vendorWorkbookId}) as additions,
      (select md5(coalesce(string_agg(x.name, '|' order by x.id), '')) from vendor_sheets x where x.vendor_workbook_id = ${vendorWorkbookId} and x.name is not null) as names,
      (select md5(coalesce(string_agg(s::text, '' order by s.round_number), '')) from submissions s where s.vendor_workbook_id = ${vendorWorkbookId}) as subs,
      (select concat_ws(':', count(*), max(created_at)) from cell_change_history h where h.vendor_workbook_id = ${vendorWorkbookId} and h.sheet_id = ${masterSheetId}) as vhist,
      (select md5(coalesce(string_agg(a::text, '' order by a.key), '')) from app_settings a where a.key = 'app') as settings,
      (select md5(coalesce(string_agg(u.id::text, '' order by u.id), '')) from users u where u.role = 'ADMIN') as admins`,
  );
}

const MASTER_VALUES = 7;
/** The part of a vendor document's fingerprint that is about the master worksheet alone (the same text `masterDocFingerprint` gives). */
export const masterKeyOf = (fingerprint: string | null): string | null => (fingerprint ? fingerprint.split('|').slice(0, MASTER_VALUES).join('|') : null);

/** The ETag: the fingerprint, who is asking (documents differ by role), what kind of document it is, the document format and the week. */
export function docEtag(fingerprint: string | null, parts: { kind: string; userId: string; role: string; sheetId: string; vendorWorkbookId?: string }, now: number = Date.now()): string | null {
  if (!fingerprint) return null;
  const h = createHash('sha256')
    .update([fingerprint, parts.kind, parts.userId, parts.role, parts.sheetId, parts.vendorWorkbookId ?? '', DOC_FORMAT, Math.floor(now / WEEK_MS)].join('\u0000'))
    .digest('hex')
    .slice(0, 32);
  return `"${h}"`;
}

const tokens = (header: string | null) => (header ?? '').split(',').map((t) => t.trim().replace(/^W\//, '')).filter(Boolean);

/**
 * True when the browser's saved copy is this version. The app also sends the tag in its own X-Doc-Etag header, because the hosting
 * platform can answer the standard If-None-Match itself without the server seeing it. When both arrive they must both name this version
 * (the standard one describes the body the browser will actually reuse).
 */
export function etagMatches(request: Request, etag: string): boolean {
  const standard = tokens(request.headers.get('if-none-match'));
  const own = tokens(request.headers.get('x-doc-etag'));
  if (own.length) return own.includes(etag) && (!standard.length || standard.includes(etag));
  return standard.includes(etag);
}

const CACHE_HEADERS = { 'Cache-Control': 'private, no-cache', Vary: 'Cookie' } as const;

export const notModified = (etag: string): Response => new Response(null, { status: 304, headers: { ETag: etag, ...CACHE_HEADERS } });

export function jsonWithEtag(body: unknown, etag: string | null): Response | Record<string, unknown> {
  if (!etag) return body as Record<string, unknown>;
  return Response.json(body, { headers: { ETag: etag, ...CACHE_HEADERS } });
}
