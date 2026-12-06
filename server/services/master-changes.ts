import { and, asc, eq, gt } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { cellChangeHistory, schemaVersions } from '../db/schema/index.js';

export interface CellChange {
  sheetId: string;
  rowId: string;
  columnId: string;
  oldValue: unknown;
  oldFormula: string | null;
  newValue: unknown;
  newFormula: string | null;
}

const same = (a: unknown, af: string | null, b: unknown, bf: string | null) => JSON.stringify([a ?? null, af ?? null]) === JSON.stringify([b ?? null, bf ?? null]);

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
  const rows = await db
    .select()
    .from(cellChangeHistory)
    .where(and(eq(cellChangeHistory.masterWorkbookId, masterWorkbookId), eq(cellChangeHistory.scope, 'MASTER'), gt(cellChangeHistory.createdAt, since), ...(sheetId ? [eq(cellChangeHistory.sheetId, sheetId)] : [])))
    .orderBy(asc(cellChangeHistory.createdAt), asc(cellChangeHistory.id));
  const byCell = new Map<string, CellChange>();
  for (const r of rows) {
    const key = `${r.sheetId}|${r.rowId}|${r.columnId}`;
    const cur = byCell.get(key);
    if (cur) {
      cur.newValue = r.newValue;
      cur.newFormula = r.newFormula;
    } else {
      byCell.set(key, { sheetId: r.sheetId, rowId: r.rowId, columnId: r.columnId, oldValue: r.oldValue, oldFormula: r.oldFormula, newValue: r.newValue, newFormula: r.newFormula });
    }
  }
  return [...byCell.values()].filter((c) => !same(c.oldValue, c.oldFormula, c.newValue, c.newFormula));
}
