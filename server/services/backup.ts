import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip, createGzip } from 'node:zlib';
import { sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';

/*
 * Full backup: every table of the app as one compressed text file, one line per record. It is read inside ONE read-only snapshot, so the
 * parts of the file always belong together even when somebody saves at the same moment. Made only when the super admin presses the button.
 *
 * Line 1 describes the file; then, per table, a line with its name and columns followed by its records (each a list of values in the
 * order of those columns); the last line holds the number of records, which is how an incomplete file is recognised.
 */
export const BACKUP_KIND = 'bhq-full-backup';
export const BACKUP_FORMAT = 1;

/** Left out on purpose: sign-in sessions, and passwords that could be misused by whoever holds the file. */
const LEFT_OUT_TABLES = new Set(['sessions', 'vendor_workbook_excel_passwords']);
const LEFT_OUT_COLUMNS = new Set(['users.password_hash']);
/** Never a valid password hash: nobody can sign in with it until a new password is set. */
const NO_PASSWORD = 'restored-without-password';

const name = (text: string) => sql.identifier(text);
const rowsOf = <T>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? []) as T[];

interface TableInfo {
  table: string;
  columns: string[];
}

/** The app's own tables, each one after the tables it refers to (the order in which they can be filled again). */
async function listTables(db: Database): Promise<TableInfo[]> {
  const cols = rowsOf<{ t: string; c: string }>(
    await db.execute(sql`
      select c.table_name as t, c.column_name as c
        from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
       where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
       order by c.table_name, c.ordinal_position`),
  );
  const links = rowsOf<{ child: string; parent: string }>(
    await db.execute(sql`
      select distinct c.relname as child, p.relname as parent
        from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_class p on p.oid = k.confrelid
       where k.contype = 'f' and c.relnamespace = 'public'::regnamespace and k.conrelid <> k.confrelid`),
  );
  const columns = new Map<string, string[]>();
  for (const { t, c } of cols) columns.set(t, [...(columns.get(t) ?? []), c]);
  const order: string[] = [];
  const visit = (t: string, path: string[]) => {
    if (order.includes(t) || !columns.has(t)) return;
    if (path.includes(t)) throw new Error(`Tables refer to each other in a circle: ${[...path, t].join(' > ')}`);
    for (const l of links) if (l.child === t) visit(l.parent, [...path, t]);
    order.push(t);
  };
  for (const t of columns.keys()) visit(t, []);
  return order.map((table) => ({ table, columns: columns.get(table)! }));
}

/** Which version of the database structure this is: the number of migrations applied. */
async function structureVersion(db: Database): Promise<number | null> {
  const [t] = rowsOf<{ there: boolean }>(await db.execute(sql`select to_regclass('drizzle.__drizzle_migrations') is not null as there`));
  if (!t?.there) return null;
  const [n] = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`));
  return n?.n ?? null;
}

export interface BackupResult {
  file: Buffer;
  tables: number;
  records: number;
}

export async function createBackup(db: Database, now: Date = new Date()): Promise<BackupResult> {
  return db.transaction(
    async (tx) => {
      const snap = tx as unknown as Database;
      const gzip = createGzip({ level: 6 });
      const parts: Buffer[] = [];
      gzip.on('data', (b: Buffer) => parts.push(b));
      const finished = once(gzip, 'end');
      const write = async (lines: string[]) => {
        if (lines.length && !gzip.write(`${lines.join('\n')}\n`)) await once(gzip, 'drain');
      };
      const tables = (await listTables(snap)).filter((t) => !LEFT_OUT_TABLES.has(t.table)).map((t) => ({ ...t, columns: t.columns.filter((c) => !LEFT_OUT_COLUMNS.has(`${t.table}.${c}`)) }));
      await write([JSON.stringify({ kind: BACKUP_KIND, format: BACKUP_FORMAT, madeAt: now.toISOString(), structure: await structureVersion(snap), leftOut: [...LEFT_OUT_TABLES, ...LEFT_OUT_COLUMNS] })]);
      let records = 0;
      for (const { table, columns } of tables) {
        await write([JSON.stringify({ table, columns })]);
        // A cursor hands the records over in portions, so a long table never has to fit in memory at once (pictures are large: few at a time).
        const portion = table === 'sheet_images' ? 4 : 2000;
        await snap.execute(sql`declare backup_rows no scroll cursor for select json_build_array(${sql.join(columns.map((c) => name(c)), sql`, `)})::text as line from ${name(table)}`);
        for (;;) {
          const lines = rowsOf<{ line: string }>(await snap.execute(sql`fetch forward ${sql.raw(String(portion))} from backup_rows`)).map((r) => r.line.replace(/\n/g, ' ')); // a line break outside a text value only
          await write(lines);
          records += lines.length;
          if (lines.length < portion) break;
        }
        await snap.execute(sql`close backup_rows`);
      }
      await write([JSON.stringify({ end: true, tables: tables.length, records })]);
      gzip.end();
      await finished;
      return { file: Buffer.concat(parts), tables: tables.length, records };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

export interface RestoreResult {
  madeAt: string;
  tables: number;
  records: number;
}

/**
 * Fills an EMPTY database (all migrations applied) from a backup file, all or nothing. Refuses a database that already holds users,
 * vendors, workbooks or history. Everybody needs a new password afterwards: passwords are not part of the file.
 */
export async function restoreBackup(db: Database, file: Buffer): Promise<RestoreResult> {
  return db.transaction(async (tx) => {
    const target = tx as unknown as Database;
    for (const t of ['users', 'vendors', 'master_workbooks', 'vendor_workbooks', 'activity_logs', 'cell_change_history']) {
      const [r] = rowsOf<{ used: boolean }>(await target.execute(sql`select exists (select 1 from ${name(t)}) as used`));
      if (r?.used) throw new Error(`The database is not empty (${t} has records). A backup is only restored into an empty database.`);
    }
    const known = new Map((await listTables(target)).map((t) => [t.table, new Set(t.columns)]));
    // Whatever the migrations themselves put in is replaced by what the file holds.
    await target.execute(sql`truncate table ${sql.join([...known.keys()].map((t) => name(t)), sql`, `)}`);

    let head: { madeAt: string; structure: number | null } | null = null;
    let current: TableInfo | null = null;
    let end: { tables: number; records: number } | null = null;
    let waiting: string[] = [];
    let size = 0;
    let tables = 0;
    let records = 0;
    const save = async () => {
      if (!current || !waiting.length) return;
      const { table, columns } = current;
      const fields = columns.map((c) => name(c));
      const extra = table === 'users' ? { into: sql`, ${name('password_hash')}`, value: sql`, ${NO_PASSWORD}` } : { into: sql``, value: sql`` };
      const record = sql`json_build_object(${sql.join(columns.map((c, i) => sql`${c}::text, line -> ${sql.raw(String(i))}`), sql`, `)})`;
      await target.execute(sql`
        insert into ${name(table)} (${sql.join(fields, sql`, `)}${extra.into})
        select ${sql.join(columns.map((c) => sql`r.${name(c)}`), sql`, `)}${extra.value}
          from json_array_elements(${`[${waiting.join(',')}]`}::json) as line, lateral json_populate_record(null::${name(table)}, ${record}) as r`);
      records += waiting.length;
      waiting = [];
      size = 0;
    };
    const lines = createInterface({ input: Readable.from([file]).pipe(createGunzip()), crlfDelay: Infinity });
    for await (const line of lines) {
      if (!line) continue;
      if (end) throw new Error('The backup file is damaged: there is text after its end.');
      if (line.startsWith('[')) {
        if (!current) throw new Error('The backup file is damaged: a record without a table.');
        waiting.push(line);
        size += line.length;
        if (waiting.length >= 1000 || size > 4_000_000) await save();
        continue;
      }
      const info = JSON.parse(line) as Record<string, unknown>;
      if (!head) {
        if (info.kind !== BACKUP_KIND || info.format !== BACKUP_FORMAT) throw new Error('This is not a full backup of this app.');
        head = { madeAt: String(info.madeAt), structure: (info.structure as number | null) ?? null };
        const have = await structureVersion(target);
        if (head.structure !== null && have !== null && have < head.structure) throw new Error(`The database structure is older (${have} migrations) than the backup (${head.structure}). Apply the migrations first.`);
        continue;
      }
      await save();
      if (info.end) {
        end = { tables: Number(info.tables), records: Number(info.records) };
        continue;
      }
      current = { table: String(info.table), columns: info.columns as string[] };
      const has = known.get(current.table);
      const missing = has ? current.columns.filter((c) => !has.has(c)) : [];
      if (!has || missing.length) throw new Error(`The database has no ${has ? `column ${missing.join(', ')} in ` : 'table '}${current.table}.`);
      tables += 1;
    }
    if (!head || !end || end.records !== records || end.tables !== tables) throw new Error('The backup file is incomplete.');
    return { madeAt: head.madeAt, tables, records };
  });
}
