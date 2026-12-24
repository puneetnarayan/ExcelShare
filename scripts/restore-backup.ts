/**
 * Restores a full backup (Storage usage page > "Download full backup") into an EMPTY database.
 *
 *   DATABASE_URL=... ADMIN_EMAIL=you@company.com npx tsx scripts/restore-backup.ts BHQ-backup-....jsonl.gz
 *
 * - The database must exist and have all migrations applied, and must not hold any users, vendors or workbooks: nothing is overwritten.
 * - All or nothing: when anything fails, the database stays as it was.
 * - Passwords are not part of a backup. The administrator named in ADMIN_EMAIL gets a temporary password (printed ONCE) and can then
 *   reset the others in the app. Vendors' Excel file passwords have to be set again too.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import { hashPassword } from '../server/auth/password.js';
import { loadLocalEnvFile } from '../server/config/env.js';
import { openDatabase } from '../server/db/client.js';
import { users } from '../server/db/schema/index.js';
import { restoreBackup } from '../server/services/backup.js';

loadLocalEnvFile();

async function main(): Promise<number> {
  const path = process.argv[2];
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!path || !email) {
    console.error('Usage: DATABASE_URL=... ADMIN_EMAIL=... npx tsx scripts/restore-backup.ts <backup file>');
    return 2;
  }
  const file = readFileSync(path);
  const { db, close } = openDatabase();
  try {
    const r = await restoreBackup(db, file);
    console.log(`Restored ${r.records} records in ${r.tables} tables (backup of ${r.madeAt}).`);
    const password = randomBytes(15).toString('base64url');
    const changed = await db
      .update(users)
      .set({ passwordHash: await hashPassword(password), mustChangePassword: true })
      .where(and(eq(sql`lower(${users.email})`, email), eq(users.role, 'ADMIN')))
      .returning({ id: users.id });
    if (!changed.length) {
      console.error('The data is restored, but no administrator has the address in ADMIN_EMAIL: no password was set.');
      return 1;
    }
    console.log('Temporary password for that administrator (shown once, change it at first login):');
    console.log(`  ${password}`);
    return 0;
  } finally {
    await close();
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : 'Restore failed');
    process.exit(1);
  },
);
