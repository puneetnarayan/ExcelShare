/**
 * Bootstrap the first ADMIN account and the BHQ department.
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... [ADMIN_NAME=...] npm run db:seed-admin
 * Credentials come from the environment only (never from files in the repository).
 * Idempotent: an existing account is never overwritten.
 */
import { eq, sql } from 'drizzle-orm';
import { newPasswordSchema, emailSchema } from '../shared/schemas/auth.js';
import { hashPassword } from '../server/auth/password.js';
import { loadLocalEnvFile } from '../server/config/env.js';
import { openDatabase } from '../server/db/client.js';
import { departments, users } from '../server/db/schema/index.js';

loadLocalEnvFile();

async function main(): Promise<number> {
  const email = emailSchema.safeParse(process.env.ADMIN_EMAIL ?? '');
  const password = newPasswordSchema.safeParse(process.env.ADMIN_PASSWORD ?? '');
  if (!email.success || !password.success) {
    console.error('ADMIN_EMAIL (valid email) and ADMIN_PASSWORD (min 12 characters) must be set in the environment.');
    return 2;
  }
  const displayName = process.env.ADMIN_NAME?.trim() || 'Administrator';

  const { db, close } = openDatabase();
  try {
    await db.insert(departments).values({ code: 'BHQ', name: 'BHQ' }).onConflictDoNothing();

    const [existing] = await db.select({ id: users.id }).from(users).where(eq(sql`lower(${users.email})`, email.data)).limit(1);
    if (existing) {
      console.log(`Account ${email.data} already exists - left unchanged.`);
      return 0;
    }
    await db.insert(users).values({
      email: email.data,
      passwordHash: await hashPassword(password.data),
      displayName,
      role: 'ADMIN',
    });
    console.log(`Created ADMIN account ${email.data}.`);
    return 0;
  } catch (e) {
    console.error(`Seed failed: ${String((e as Error).message).replace(/postgres(ql)?:\/\/\S+/gi, '[redacted-url]')}`);
    return 1;
  } finally {
    await close().catch(() => undefined);
  }
}

process.exit(await main());
