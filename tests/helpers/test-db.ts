import { eq, inArray, sql } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { Database, OpenDatabase } from '../../server/db/client.js';
import { hashPassword } from '../../server/auth/password.js';
import * as schema from '../../server/db/schema/index.js';

/** In-memory PostgreSQL (PGlite) with the REAL migration files applied. Not Neon. */
export async function createTestDb() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: './drizzle' });
  const typed = db as unknown as Database;
  const openDb: OpenDatabase = () => ({ db: typed, close: async () => undefined });
  return { db: typed, openDb, close: () => client.close() };
}

export const ADMIN_PASSWORD = 'Admin-Passw0rd-Long!';
export const VENDOR_PASSWORD = 'Vendor-Passw0rd-Long!';

export async function seedBasics(db: Database) {
  const { users, vendors, vendorMembers } = schema;
  const [admin] = await db
    .insert(users)
    .values({ email: 'admin@example.test', passwordHash: await hashPassword(ADMIN_PASSWORD), displayName: 'Admin', role: 'ADMIN' })
    .returning();
  const [abb] = await db.insert(vendors).values({ code: 'ABB', name: 'ABB' }).returning();
  const [siemens] = await db.insert(vendors).values({ code: 'SIEMENS', name: 'Siemens' }).returning();
  const [abbUser] = await db
    .insert(users)
    .values({ email: 'user@abb.example.test', passwordHash: await hashPassword(VENDOR_PASSWORD), displayName: 'ABB User', role: 'VENDOR_MEMBER' })
    .returning();
  const [siemensUser] = await db
    .insert(users)
    .values({ email: 'user@siemens.example.test', passwordHash: await hashPassword(VENDOR_PASSWORD), displayName: 'Siemens User', role: 'VENDOR_ADMIN' })
    .returning();
  await db.insert(vendorMembers).values([
    { vendorId: abb!.id, userId: abbUser!.id },
    { vendorId: siemens!.id, userId: siemensUser!.id },
  ]);
  return { admin: admin!, abb: abb!, siemens: siemens!, abbUser: abbUser!, siemensUser: siemensUser! };
}

/** Builds department -> category -> master workbook -> sheet/row/column -> vendor workbooks. */
export async function seedWorkbookGraph(db: Database, vendorIds: string[]) {
  const s = schema;
  await db.insert(s.departments).values({ code: 'BHQ', name: 'BHQ' }).onConflictDoNothing();
  const [dept] = await db.select().from(s.departments).where(eq(sql`lower(${s.departments.code})`, 'bhq'));
  const [cat] = await db.insert(s.procurementCategories).values({ departmentId: dept!.id, code: 'PLC', name: 'PLC' }).returning();
  const [master] = await db.insert(s.masterWorkbooks).values({ categoryId: cat!.id, code: 'BHQ_PLC_Master', name: 'BHQ PLC Master' }).returning();
  const [sheet] = await db.insert(s.masterSheets).values({ masterWorkbookId: master!.id, name: 'Technical', position: 1, introducedVersion: 1 }).returning();
  const [row] = await db.insert(s.masterRows).values({ sheetId: sheet!.id, position: 1, introducedVersion: 1 }).returning();
  const [col] = await db.insert(s.masterColumns).values({ sheetId: sheet!.id, header: 'Offered price', position: 1, owner: 'VENDOR', introducedVersion: 1 }).returning();
  const workbooks = [];
  for (const [i, vendorId] of vendorIds.entries()) {
    const [assignment] = await db.insert(s.vendorAssignments).values({ masterWorkbookId: master!.id, vendorId }).returning();
    const [wb] = await db
      .insert(s.vendorWorkbooks)
      .values({ assignmentId: assignment!.id, masterWorkbookId: master!.id, vendorId, code: `BHQ_PLC_V${i}`, name: `BHQ PLC V${i}` })
      .returning();
    workbooks.push(wb!);
    // Vendor users only see workbooks allotted to their own e-mail: allot this one to every user of the vendor, as the old behaviour did.
    const members = await db.select({ userId: schema.vendorMembers.userId }).from(schema.vendorMembers).where(eq(schema.vendorMembers.vendorId, vendorId));
    if (members.length) await db.insert(schema.vendorWorkbookUsers).values(members.map((m) => ({ vendorWorkbookId: wb!.id, userId: m.userId })));
  }
  return { dept: dept!, cat: cat!, master: master!, sheet: sheet!, row: row!, col: col!, workbooks };
}

/** Ids of every sign-in account of the given vendors (to allot a workbook to all of them, as vendor-side tests need). */
export async function userIdsOf(db: Database, vendorIds: string[]): Promise<string[]> {
  if (!vendorIds.length) return [];
  const rows = await db.select({ u: schema.vendorMembers.userId }).from(schema.vendorMembers).where(inArray(schema.vendorMembers.vendorId, vendorIds));
  return rows.map((r) => r.u);
}
