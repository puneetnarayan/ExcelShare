import { eq, sql } from 'drizzle-orm';
import { hashPassword } from '../auth/password.js';
import { generateTemporaryPassword } from '../auth/temp-password.js';
import type { Database } from '../db/client.js';
import { departments, users } from '../db/schema/index.js';
import { recordActivity } from './audit.js';

export type BootstrapResult =
  | { created: true; email: string; temporaryPassword: string | null }
  | { created: false; reason: 'admin_exists' };

// Arbitrary constant: serialises concurrent bootstrap runs on the same database.
const BOOTSTRAP_LOCK_KEY = 7_340_211;

/**
 * One-time creation of the first ADMIN. There is deliberately NO HTTP endpoint for this:
 * it can only be run by someone who already holds the database credentials (an operator
 * running `npm run db:bootstrap-admin`).
 *
 * - Refuses if ANY admin already exists (not just one with the same email), so it cannot be
 *   used later to add or replace administrators.
 * - Runs in a transaction under an advisory lock, so two concurrent runs cannot both succeed.
 * - No default password exists anywhere: either the operator supplies one at run time, or a
 *   random temporary password is generated, printed once and must be changed at first login.
 */
export async function bootstrapFirstAdmin(
  db: Database,
  input: { email: string; displayName: string; password?: string | undefined; source?: 'cli' | 'preview_setup_page' },
): Promise<BootstrapResult> {
  const generated = input.password === undefined ? generateTemporaryPassword() : null;
  const password = input.password ?? generated!;
  const passwordHash = await hashPassword(password);

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${BOOTSTRAP_LOCK_KEY})`);
    const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.role, 'ADMIN')).limit(1);
    if (existing) return { created: false as const, reason: 'admin_exists' as const };

    await tx.insert(departments).values({ code: 'BHQ', name: 'BHQ' }).onConflictDoNothing();
    const [admin] = await tx
      .insert(users)
      .values({
        email: input.email,
        passwordHash,
        displayName: input.displayName,
        role: 'ADMIN',
        // A password the operator chose is theirs; a generated one must be replaced at first login.
        mustChangePassword: generated !== null,
      })
      .returning({ id: users.id });
    await recordActivity(tx as unknown as Database, {
      actorUserId: admin!.id,
      actorRole: 'ADMIN',
      action: 'admin.bootstrapped',
      entityType: 'user',
      entityId: admin!.id,
      metadata: { email: input.email, passwordGenerated: generated !== null, source: input.source ?? 'cli' },
    });
    return { created: true as const, email: input.email, temporaryPassword: generated };
  });
}
