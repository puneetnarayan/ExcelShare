import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { schemaVersions } from '../db/schema/index.js';

export interface CellChange {
  sheetId: string;
  rowId: string;
  columnId: string;
  oldValue: unknown;
  oldFormula: string | null;
  newValue: unknown;
  newFormula: string | null;
}

/** When version 1 of the master was published (the first data any vendor could have received); null if never recorded. */
export async function firstPublishedAt(db: Database, masterWorkbookId: string): Promise<Date | null> {
  const [v] = await db.select({ at: schemaVersions.publishedAt }).from(schemaVersions).where(and(eq(schemaVersions.masterWorkbookId, masterWorkbookId), eq(schemaVersions.version, 1))).limit(1);
  return v?.at ?? null;
}

/** When the given published version went out. */
export async function publishedAtOf(db: Database, masterWorkbookId: string, version: number): Promise<Date | null> {
  const [v] = await db.select({ at: schemaVersions.publishedAt }).from(schemaVersions).where(and(eq(schemaVersions.masterWorkbookId, masterWorkbookId), eq(schemaVersions.version, version))).limit(1);
  return v?.at ?? null;
}

/**
 * Net content changes of master cells after `since`: per cell, the value it had at `since` versus the value now.
 * A cell edited and then edited back is not a change. Style-only edits are not recorded in the history at all.
 */
export async function netChangesSince(db: Database, masterWorkbookId: string, since: Date, sheetId?: string): Promise<CellChange[]> {
  // The database pairs the first and the last entry of each cell and sends only the cells that really differ (the history itself is long).
  const val = (column: string) => sql.raw(`coalesce(${column}->'v', 'null'::jsonb)`);
  const res = (await db.execute(sql`
    with h as (
      select sheet_id, row_id, column_id, old_value, old_formula, new_value, new_formula, created_at, id,
             row_number() over (partition by sheet_id, row_id, column_id order by created_at, id) as first_n,
             row_number() over (partition by sheet_id, row_id, column_id order by created_at desc, id desc) as last_n
        from cell_change_history
       where master_workbook_id = ${masterWorkbookId} and scope = 'MASTER' and created_at > ${since.toISOString()}::timestamptz ${sheetId ? sql`and sheet_id = ${sheetId}` : sql``}
    )
    select a.sheet_id, a.row_id, a.column_id, a.old_value, a.old_formula, z.new_value, z.new_formula
      from h a
      join h z on z.sheet_id = a.sheet_id and z.row_id = a.row_id and z.column_id = a.column_id and z.last_n = 1
     where a.first_n = 1 and (${val('a.old_value')} <> ${val('z.new_value')} or a.old_formula is distinct from z.new_formula)
     order by a.created_at, a.id`)) as unknown as { rows: Record<string, unknown>[] };
  const scalar = (raw: unknown): unknown => ((typeof raw === 'string' ? JSON.parse(raw) : raw) as { v?: unknown } | null)?.v ?? null;
  return res.rows.map((r) => ({
    sheetId: String(r.sheet_id),
    rowId: String(r.row_id),
    columnId: String(r.column_id),
    oldValue: scalar(r.old_value),
    oldFormula: (r.old_formula as string | null) ?? null,
    newValue: scalar(r.new_value),
    newFormula: (r.new_formula as string | null) ?? null,
  }));
}
