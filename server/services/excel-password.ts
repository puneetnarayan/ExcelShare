import { createHash, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { ExcelProtection } from '../../shared/schemas/excel-password.js';
import type { Database } from '../db/client.js';
import { orUntilMigrated } from '../db/tolerant.js';
import { vendorWorkbookExcelPasswords, vendorWorkbooks } from '../db/schema/index.js';
import { notFound } from '../http/errors.js';
import { recordActivity } from './audit.js';
import type { AuditMeta } from './admin.js';

/*
 * The optional password of a vendor's Excel file (sheet protection). The Admin reads it back in plain text; a vendor only
 * ever receives the salted SHA-512 hash that Excel itself stores in the file, so the vendor's browser never sees the password.
 */

const SPIN_COUNT = 100_000;

/** The hash Excel stores for a protected sheet (the same algorithm ExcelJS uses for `worksheet.protect`). */
export function excelProtectionHash(password: string, saltBase64 = randomBytes(16).toString('base64')): ExcelProtection {
  const sha = (...parts: Buffer[]) => createHash('sha512').update(Buffer.concat(parts)).digest();
  let key = sha(Buffer.from(saltBase64, 'base64'), Buffer.from(password, 'utf16le'));
  for (let i = 0; i < SPIN_COUNT; i++) {
    const n = Buffer.alloc(4);
    n.writeUInt32LE(i, 0);
    key = sha(key, n);
  }
  return { algorithmName: 'SHA-512', saltValue: saltBase64, spinCount: SPIN_COUNT, hashValue: key.toString('base64') };
}

/** Admin only: the password in plain text, or null when none is set (also null until the migration is applied). */
export async function getExcelPassword(db: Database, vendorWorkbookId: string): Promise<string | null> {
  const rows = await orUntilMigrated(
    () => db.select({ password: vendorWorkbookExcelPasswords.password }).from(vendorWorkbookExcelPasswords).where(eq(vendorWorkbookExcelPasswords.vendorWorkbookId, vendorWorkbookId)).limit(1),
    async () => [] as { password: string }[],
  );
  return rows[0]?.password ?? null;
}

/** What a vendor's browser (or the e-mailed copy) needs to protect the file: the hash, never the password. */
export async function getExcelProtection(db: Database, vendorWorkbookId: string): Promise<ExcelProtection | null> {
  const password = await getExcelPassword(db, vendorWorkbookId);
  return password ? excelProtectionHash(password) : null;
}

/** Which of these vendor workbooks have a password (for the Admin lists; no password is returned). */
export async function excelPasswordFlags(db: Database): Promise<Set<string>> {
  const rows = await orUntilMigrated(
    () => db.select({ id: vendorWorkbookExcelPasswords.vendorWorkbookId }).from(vendorWorkbookExcelPasswords),
    async () => [] as { id: string }[],
  );
  return new Set(rows.map((r) => r.id));
}

/** Sets (`password` text) or removes (`null`) the password. Audited without the password itself. */
export async function setExcelPassword(db: Database, vendorWorkbookId: string, password: string | null, actor: SessionUser, meta: AuditMeta): Promise<{ password: string | null }> {
  const [wb] = await db.select({ id: vendorWorkbooks.id, code: vendorWorkbooks.code, masterWorkbookId: vendorWorkbooks.masterWorkbookId }).from(vendorWorkbooks).where(eq(vendorWorkbooks.id, vendorWorkbookId)).limit(1);
  if (!wb) throw notFound();
  if (password === null) await db.delete(vendorWorkbookExcelPasswords).where(eq(vendorWorkbookExcelPasswords.vendorWorkbookId, vendorWorkbookId));
  else
    await db
      .insert(vendorWorkbookExcelPasswords)
      .values({ vendorWorkbookId, password, setBy: actor.id })
      .onConflictDoUpdate({ target: vendorWorkbookExcelPasswords.vendorWorkbookId, set: { password, setBy: actor.id, updatedAt: new Date() } });
  await recordActivity(db, { actorUserId: actor.id, actorRole: actor.role, action: password === null ? 'vendor_workbook.excel_password_removed' : 'vendor_workbook.excel_password_set', entityType: 'vendor_workbook', entityId: vendorWorkbookId, masterWorkbookId: wb.masterWorkbookId, metadata: { workbook: wb.code }, ...meta });
  return { password };
}
