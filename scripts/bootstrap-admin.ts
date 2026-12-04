/**
 * One-time bootstrap of the FIRST Admin account.
 *
 *   ADMIN_EMAIL=you@company.com [ADMIN_NAME="Full Name"] [ADMIN_PASSWORD=...] npm run db:bootstrap-admin
 *
 * - Needs DATABASE_URL (the operator's own access). There is no web endpoint for this.
 * - Refuses to run if any Admin already exists.
 * - If ADMIN_PASSWORD is omitted a random temporary password is generated, printed ONCE and
 *   must be changed at first login. Never commit or paste a password into chat/issues.
 */
import { emailSchema, newPasswordSchema } from '../shared/schemas/auth.js';
import { loadLocalEnvFile } from '../server/config/env.js';
import { openDatabase } from '../server/db/client.js';
import { bootstrapFirstAdmin } from '../server/services/bootstrap.js';

loadLocalEnvFile();

async function main(): Promise<number> {
  const email = emailSchema.safeParse(process.env.ADMIN_EMAIL ?? '');
  if (!email.success) {
    console.error('ADMIN_EMAIL must be set to a valid email address.');
    return 2;
  }
  let password: string | undefined;
  if (process.env.ADMIN_PASSWORD) {
    const parsed = newPasswordSchema.safeParse(process.env.ADMIN_PASSWORD);
    if (!parsed.success) {
      console.error('ADMIN_PASSWORD must be at least 12 characters (or omit it to generate a temporary one).');
      return 2;
    }
    password = parsed.data;
  }
  const displayName = process.env.ADMIN_NAME?.trim() || 'Administrator';

  const { db, close } = openDatabase();
  try {
    const result = await bootstrapFirstAdmin(db, { email: email.data, displayName, password });
    if (!result.created) {
      console.error('An Admin account already exists. Bootstrap is one-time only - nothing was changed.');
      return 1;
    }
    console.log(`Created the first Admin account: ${result.email}`);
    if (result.temporaryPassword) {
      console.log('One-time temporary password (shown once, change it at first login):');
      console.log(`  ${result.temporaryPassword}`);
    }
    return 0;
  } catch (e) {
    console.error(`Bootstrap failed: ${String((e as Error).message).replace(/postgres(ql)?:\/\/\S+/gi, '[redacted-url]')}`);
    return 1;
  } finally {
    await close().catch(() => undefined);
  }
}

process.exit(await main());
