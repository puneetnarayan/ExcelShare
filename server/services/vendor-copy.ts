import { sql } from 'drizzle-orm';
import type { CellScalar } from '../../shared/cell-values.js';
import { isHeadingEcho } from '../../shared/heading-echo.js';
import { withDefaults, type AppSettings } from '../../shared/schemas/settings.js';
import type { DocColumn, DocRow } from '../../shared/sheet-document.js';
import type { VendorAdditions } from '../../shared/vendor-removals.js';
import type { Database } from '../db/client.js';
import { orUntilMigrated } from '../db/tolerant.js';
import { notFound } from '../http/errors.js';

/**
 * Everything one vendor's copy of a worksheet adds to the master worksheet, read with ONE statement. Every separate statement is a trip to
 * the database and back, and opening one worksheet used to make eleven of them for this alone.
 *
 * Who may see the copy is checked by the callers, before this is used.
 */
export interface VendorAnswer {
  masterRowId: string;
  masterColumnId: string;
  value: CellScalar;
  formula: string | null;
  version: number;
  /** The last writer is an administrator (now). */
  byAdmin: boolean;
}

/** What the header dates of a vendor's copy are worked out from (see work-dates.ts). */
export interface WorkDates {
  vendorName: string;
  settings: AppSettings;
  /** Oldest round first. `made` is when it happened, `shown` the date it shows. */
  submissions: { made: Date; shown: Date; reviewedAt: Date | null; reopenedAt: Date | null }[];
  /** [id, newest answer in it]; a column title saved as an answer by an older version does not count. */
  columnWork: [string, Date][];
  rowWork: [string, Date][];
}

export interface VendorCopy {
  workbook: { id: string; assignmentId: string; masterWorkbookId: string; vendorId: string; createdAt: Date };
  changeColour: string | null;
  removedColumns: Set<string>;
  removedRows: Set<string>;
  /** Rows / columns the Admin added to this vendor's workbook only, oldest first. */
  additions: VendorAdditions;
  /** The worksheet's name in this vendor's workbook, when it was renamed there. */
  name: string | null;
  /** Rows / columns were added to or removed from another worksheet of this workbook, or it was renamed (matters to formulas that read it). */
  othersChanged: boolean;
  answers: VendorAnswer[];
  dates: WorkDates;
  /** Cells whose last writer is not an administrator, written after the Admin's last decision (or after the allotment). Oldest first. */
  vendorWrote: { rowId: string; columnId: string }[];
}

export interface RawAddition {
  columnId: string | null;
  rowId: string | null;
  afterId: string | null;
  position: number;
  width: number | null;
  createdAt: string;
}
/** The columns of an addition that both readers select (see `toAdditions`). */
export const additionJson = sql`json_build_object('columnId', a.column_id, 'rowId', a.row_id, 'afterId', a.after_id, 'position', a.position, 'width', (select width from master_columns where id = a.column_id), 'createdAt', a.created_at)`;

/** An added column takes answers like a vendor column; an added row is open where its columns are. Neither carries rules of its own. */
export function toAdditions(raw: RawAddition[]): VendorAdditions {
  const out: VendorAdditions = { columns: [], rows: [] };
  for (const a of raw) {
    const place = { afterId: a.afterId, position: a.position };
    const changedAt = new Date(a.createdAt).toISOString();
    if (a.columnId) {
      const item: DocColumn = { id: a.columnId, header: '', dataType: 'TEXT', owner: 'VENDOR', isRequired: false, visibleToVendors: true, width: a.width ?? 160, choices: [], defaultValue: null, currency: null, validation: null, changedAt, changedKind: 'changed' };
      out.columns.push({ item, ...place });
    } else if (a.rowId) {
      const item: DocRow = { id: a.rowId, height: null, vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false, changedAt, changedKind: 'changed' };
      out.rows.push({ item, ...place });
    }
  }
  return out;
}

interface Raw {
  assignmentId: string;
  masterWorkbookId: string;
  vendorId: string;
  createdAt: string;
  sheet: string | null;
  vendorName: string | null;
  changeColour: string | null;
  settings: unknown;
  removals: [string | null, string | null][];
  additions: RawAddition[];
  sheetName: string | null;
  othersChanged: boolean;
  submissions: [string, string, string | null, string | null][];
  answers: [string, string, { v?: CellScalar } | null, string | null, number, boolean][];
  columnWork: [string, string][];
  rowWork: [string, string][];
  vendorWrote: [string, string][];
}

/** Until the migrations that add them have been applied, the added rows / columns (0022), and then the change colour, the settings and the removed columns / rows, are left out. */
export const loadVendorCopy = (db: Database, vendorWorkbookId: string, masterSheetId: string): Promise<VendorCopy> =>
  orUntilMigrated(
    () => readVendorCopy(db, vendorWorkbookId, masterSheetId, true, true),
    () => orUntilMigrated(() => readVendorCopy(db, vendorWorkbookId, masterSheetId, true, false), () => readVendorCopy(db, vendorWorkbookId, masterSheetId, false, false)),
  );

async function readVendorCopy(db: Database, vendorWorkbookId: string, masterSheetId: string, migrated: boolean, structure: boolean): Promise<VendorCopy> {
  const list = (query: ReturnType<typeof sql>) => sql`(select coalesce(json_agg(x.item order by x.n), '[]'::json) from (${query}) x)`;
  const res = (await db.execute(sql`
    with w as (select * from vendor_workbooks where id = ${vendorWorkbookId}),
    vs as (select id from vendor_sheets where vendor_workbook_id = ${vendorWorkbookId} and master_sheet_id = ${masterSheetId} and archived_at is null limit 1),
    subs as (select * from submissions where vendor_workbook_id = ${vendorWorkbookId}),
    resp as (select * from vendor_responses where vendor_sheet_id = (select id from vs)),
    work as (select master_column_id, master_row_id, updated_at from resp where coalesce(value->>'v', '') !~ E'^[^\\n]{1,80}\\ndt:'),
    decided as (select date_trunc('milliseconds', greatest((select created_at from w), (select max(reviewed_at) from subs), (select max(reopened_at) from subs))) as at),
    hist as (
      select distinct on (row_id, column_id) row_id, column_id, changed_by_role, created_at
        from cell_change_history
       where vendor_workbook_id = ${vendorWorkbookId} and scope = 'VENDOR' and sheet_id = ${masterSheetId}
       order by row_id, column_id, created_at desc, id desc)
    select json_build_object(
      'assignmentId', w.assignment_id, 'masterWorkbookId', w.master_workbook_id, 'vendorId', w.vendor_id, 'createdAt', w.created_at,
      'sheet', (select id from vs),
      'vendorName', (select name from vendors where id = w.vendor_id),
      'changeColour', ${migrated ? sql`(select change_colour from vendor_assignments where id = w.assignment_id)` : sql`null`},
      'settings', ${migrated ? sql`(select value from app_settings where key = 'app')` : sql`null`},
      'removals', ${!migrated ? sql`'[]'::json` : list(sql`select json_build_array(column_id, row_id) as item, id as n from vendor_workbook_removals where vendor_workbook_id = w.id and master_sheet_id = ${masterSheetId}`)},
      'additions', ${!structure ? sql`'[]'::json` : list(sql`select ${additionJson} as item, a.seq as n from vendor_workbook_additions a where a.vendor_workbook_id = w.id and a.master_sheet_id = ${masterSheetId}`)},
      'sheetName', ${!structure ? sql`null` : sql`(select name from vendor_sheets where id = (select id from vs))`},
      'othersChanged', ${!structure ? sql`false` : sql`(exists (select 1 from vendor_workbook_additions x where x.vendor_workbook_id = w.id and x.master_sheet_id <> ${masterSheetId})
         or exists (select 1 from vendor_workbook_removals x where x.vendor_workbook_id = w.id and x.master_sheet_id <> ${masterSheetId})
         or exists (select 1 from vendor_sheets x where x.vendor_workbook_id = w.id and x.master_sheet_id <> ${masterSheetId} and x.name is not null))`},
      'submissions', ${list(sql`select json_build_array(created_at, submitted_at, reviewed_at, reopened_at) as item, round_number as n from subs`)},
      'answers', ${list(sql`select json_build_array(master_row_id, master_column_id, value, formula, version, exists (select 1 from users u where u.id = resp.updated_by and u.role = 'ADMIN')) as item, id as n from resp`)},
      'columnWork', (select coalesce(json_agg(json_build_array(id, at)), '[]'::json) from (select master_column_id as id, max(updated_at) as at from work group by 1) x),
      'rowWork', (select coalesce(json_agg(json_build_array(id, at)), '[]'::json) from (select master_row_id as id, max(updated_at) as at from work group by 1) x),
      'vendorWrote', ${list(sql`select json_build_array(row_id, column_id) as item, created_at as n from hist where changed_by_role is distinct from 'ADMIN' and date_trunc('milliseconds', created_at) > (select at from decided)`)}
    ) as copy from w`)) as unknown as { rows: { copy: Raw | string }[] };
  const found = res.rows[0]?.copy;
  const raw = typeof found === 'string' ? (JSON.parse(found) as Raw) : found;
  if (!raw?.sheet) throw notFound();
  const date = (x: string | null) => (x === null ? null : new Date(x));
  return {
    workbook: { id: vendorWorkbookId, assignmentId: raw.assignmentId, masterWorkbookId: raw.masterWorkbookId, vendorId: raw.vendorId, createdAt: new Date(raw.createdAt) },
    changeColour: raw.changeColour,
    removedColumns: new Set(raw.removals.flatMap(([c]) => (c ? [c] : []))),
    removedRows: new Set(raw.removals.flatMap(([, r]) => (r ? [r] : []))),
    additions: toAdditions(raw.additions),
    name: raw.sheetName,
    othersChanged: raw.othersChanged,
    // A column title that an older version saved as an answer is not content.
    answers: raw.answers.flatMap(([masterRowId, masterColumnId, value, formula, version, byAdmin]) => (isHeadingEcho(value?.v) ? [] : [{ masterRowId, masterColumnId, value: value?.v ?? null, formula, version, byAdmin }])),
    dates: {
      vendorName: raw.vendorName ?? '',
      settings: withDefaults(raw.settings),
      submissions: raw.submissions.map(([made, shown, reviewedAt, reopenedAt]) => ({ made: new Date(made), shown: new Date(shown), reviewedAt: date(reviewedAt), reopenedAt: date(reopenedAt) })),
      columnWork: raw.columnWork.map(([id, at]) => [id, new Date(at)]),
      rowWork: raw.rowWork.map(([id, at]) => [id, new Date(at)]),
    },
    vendorWrote: raw.vendorWrote.map(([rowId, columnId]) => ({ rowId, columnId })),
  };
}
