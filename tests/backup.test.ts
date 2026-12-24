import { gunzipSync, gzipSync } from 'node:zlib';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { createBackup, restoreBackup } from '../server/services/backup.js';
import { createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

type Db = Awaited<ReturnType<typeof createTestDb>>;
let from: Db;
let to: Db;
beforeAll(async () => {
  from = await createTestDb();
  to = await createTestDb();
  const basics = await seedBasics(from.db);
  const g = await seedWorkbookGraph(from.db, [basics.abb.id, basics.siemens.id]);
  const [col] = await from.db.insert(s.masterColumns).values({ sheetId: g.sheet.id, header: 'Näme "x"\nline 2', position: 50, owner: 'VENDOR', introducedVersion: 1 }).returning();
  const rows = await from.db.insert(s.masterRows).values(Array.from({ length: 2300 }, (_, i) => ({ sheetId: g.sheet.id, position: 100 + i, introducedVersion: 1 }))).returning();
  const values: unknown[] = ['text\nwith a line', 12.5, true, null, '[starts like a record', '{"end":true}', '₹ ü 漢'];
  await from.db.insert(s.masterCells).values(rows.map((r, i) => ({ sheetId: g.sheet.id, rowId: r.id, columnId: col!.id, value: values[i % values.length] as never, style: { bl: 1, ff: 'A "q"' }, formula: i % 5 ? null : '=A1' })));
  await from.db.insert(s.cellChangeHistory).values({ scope: 'MASTER', masterWorkbookId: g.master.id, sheetId: g.sheet.id, rowId: rows[0]!.id, columnId: col!.id, newValue: 'x', changedByRole: 'ADMIN', source: 'UI' } as never);
  await from.db.insert(s.sheetImages).values({ sha256: 'a'.repeat(64), mime: 'image/png', width: 1, height: 1, bytes: 3, data: 'QUJD' });
  await from.db.insert(s.vendorWorkbookExcelPasswords).values({ vendorWorkbookId: g.workbooks[0]!.id, password: 'Excel-Secret-1' });
}, 60_000);
afterAll(async () => {
  await from.close();
  await to.close();
});

const rowsOf = (r: unknown) => (r as { rows: Record<string, unknown>[] }).rows;
/** Every record of every table as text, so that two databases can be compared exactly. */
async function everything(db: Database): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const { n } of rowsOf(await db.execute(sql`select tablename as n from pg_tables where schemaname = 'public' order by 1`)) as { n: string }[]) {
    if (n === 'sessions' || n === 'vendor_workbook_excel_passwords') continue;
    const drop = n === 'users' ? sql` - 'password_hash'` : sql``;
    out[n] = rowsOf(await db.execute(sql`select (to_jsonb(t)${drop})::text as x from ${sql.identifier(n)} t order by 1`)).map((r) => String(r.x));
  }
  return out;
}

describe('full backup', () => {
  it('restores into an empty database exactly as it was', async () => {
    const backup = await createBackup(from.db);
    const before = await everything(from.db);
    expect(backup.records).toBe(Object.values(before).reduce((n, x) => n + x.length, 0));
    expect(await restoreBackup(to.db, backup.file)).toMatchObject({ records: backup.records, tables: backup.tables });
    expect(await everything(to.db)).toEqual(before);
  }, 60_000);

  it('holds no passwords, and nobody can sign in with a restored account until a new one is set', async () => {
    const text = gunzipSync((await createBackup(from.db)).file).toString();
    expect(text).not.toContain('Excel-Secret-1');
    expect(text).not.toMatch(/scrypt/i);
    const [u] = await to.db.select({ h: s.users.passwordHash }).from(s.users).limit(1);
    expect(u!.h).toBe('restored-without-password');
  });

  it('refuses a database that is in use, a cut-off file and a wrong file, and then changes nothing', async () => {
    const { file } = await createBackup(from.db);
    await expect(restoreBackup(from.db, file)).rejects.toThrow('not empty');
    const empty = await createTestDb();
    try {
      const lines = gunzipSync(file).toString().trimEnd().split('\n');
      await expect(restoreBackup(empty.db, gzipSync(lines.slice(0, -1).join('\n')))).rejects.toThrow('incomplete');
      await expect(restoreBackup(empty.db, gzipSync([...lines.slice(0, -2), lines.at(-1)].join('\n')))).rejects.toThrow('incomplete');
      const record = lines.findIndex((l) => l.startsWith('['));
      await expect(restoreBackup(empty.db, gzipSync(lines.filter((_, i) => i !== record).join('\n')))).rejects.toThrow();
      await expect(restoreBackup(empty.db, file.subarray(0, file.length - 200))).rejects.toThrow();
      await expect(restoreBackup(empty.db, gzipSync('{"some":"file"}'))).rejects.toThrow('not a full backup');
      expect(Object.values(await everything(empty.db)).every((x) => x.length === 0)).toBe(true);
    } finally {
      await empty.close();
    }
  }, 60_000);
});
