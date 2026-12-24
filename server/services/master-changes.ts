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

/** When the given published version went out. */
export async function publishedAtOf(db: Database, masterWorkbookId: string, version: number): Promise<Date | null> {
  const [v] = await db.select({ at: schemaVersions.publishedAt }).from(schemaVersions).where(and(eq(schemaVersions.masterWorkbookId, masterWorkbookId), eq(schemaVersions.version, version))).limit(1);
  return v?.at ?? null;
}

/** Since version 1 of the master was published (the first data any vendor could have received). Never published: there are no changes. */
export const FIRST_PUBLISHED = 'first published' as const;
/** To the millisecond, like every other time this app compares with the history. */
const firstPublished = (masterWorkbookId: string) => sql`(select date_trunc('milliseconds', published_at) from schema_versions where master_workbook_id = ${masterWorkbookId} and version = 1)`;

/**
 * Net content changes of master cells after `since`: per cell, the value it had at `since` versus the value now.
 * A cell edited and then edited back is not a change. Style-only edits are not recorded in the history at all.
 */
export async function netChangesSince(db: Database, masterWorkbookId: string, since: Date | typeof FIRST_PUBLISHED, sheetIds?: string | string[]): Promise<CellChange[]> {
  const ids = sheetIds === undefined ? null : [sheetIds].flat();
  if (ids && !ids.length) return [];
  const only = ids ? sql`and sheet_id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``;
  // The database pairs the first and the last entry of each cell and sends only the cells that really differ (the history itself is long).
  const val = (column: string) => sql.raw(`coalesce(${column}->'v', 'null'::jsonb)`);
  const res = (await db.execute(sql`
    with h as (
      select sheet_id, row_id, column_id, old_value, old_formula, new_value, new_formula, created_at, id,
             row_number() over (partition by sheet_id, row_id, column_id order by created_at, id) as first_n,
             row_number() over (partition by sheet_id, row_id, column_id order by created_at desc, id desc) as last_n
        from cell_change_history
       where master_workbook_id = ${masterWorkbookId} and scope = 'MASTER' and created_at > ${since === FIRST_PUBLISHED ? firstPublished(masterWorkbookId) : sql`${since.toISOString()}::timestamptz`} ${only}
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

/**
 * The same question for several starting times at once, and only WHICH cells changed: for every time, the cells ("sheet|row|column") whose
 * content now differs from what it was then. The history is read once, whatever the number of times.
 */
export async function changedCellsSince(db: Database, masterWorkbookId: string, since: (Date | typeof FIRST_PUBLISHED)[]): Promise<Set<string>[]> {
  const out = since.map(() => new Set<string>());
  if (!since.length) return out;
  const val = (column: string) => sql.raw(`coalesce(${column}->'v', 'null'::jsonb)`);
  const times = sql.join(since.map((at, i) => sql`(${i}::int, ${at === FIRST_PUBLISHED ? firstPublished(masterWorkbookId) : sql`${at.toISOString()}::timestamptz`})`), sql`, `);
  const res = (await db.execute(sql`
    with since (n, at) as (values ${times}),
    h as materialized (
      select sheet_id, row_id, column_id, old_value, old_formula, new_value, new_formula, created_at, id
        from cell_change_history
       where master_workbook_id = ${masterWorkbookId} and scope = 'MASTER' and created_at > (select min(at) from since)),
    last as (select distinct on (sheet_id, row_id, column_id) sheet_id, row_id, column_id, new_value, new_formula from h order by sheet_id, row_id, column_id, created_at desc, id desc),
    first as (
      select distinct on (s.n, h.sheet_id, h.row_id, h.column_id) s.n, h.sheet_id, h.row_id, h.column_id, h.old_value, h.old_formula
        from since s join h on h.created_at > s.at
       order by s.n, h.sheet_id, h.row_id, h.column_id, h.created_at, h.id)
    select a.sheet_id, a.row_id, a.column_id, string_agg(a.n::text, ',') as ns
      from first a join last z using (sheet_id, row_id, column_id)
     where ${val('a.old_value')} <> ${val('z.new_value')} or a.old_formula is distinct from z.new_formula
     group by 1, 2, 3`)) as unknown as { rows: { sheet_id: string; row_id: string; column_id: string; ns: string }[] };
  for (const r of res.rows) for (const n of r.ns.split(',')) out[Number(n)]!.add(`${r.sheet_id}|${r.row_id}|${r.column_id}`);
  return out;
}
