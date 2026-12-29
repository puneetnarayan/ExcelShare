import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { hashPassword } from '../auth/password.js';
import type { Database } from '../db/client.js';
import { activityLogs, sessions, users } from '../db/schema/index.js';
import { HttpError, tooManyRequests } from '../http/errors.js';
import { recordActivity } from './audit.js';
import { appBaseUrl, emailConfigured, sendPasswordResetLink } from './notifications.js';

/**
 * "Forgot password?" for Admin accounts (mail to vendors is switched off; vendors ask the Admin).
 *
 * The link carries a signed token and nothing is stored: the signature covers the account, its address, the expiry AND the current
 * password hash, so a link stops working as soon as the password changes (it can be used once). The signing key also contains a
 * server secret that is not in the database, so a copy of the database (a backup) is not enough to make a link.
 */
export const RESET_MINUTES = 30;
export const MAX_PER_ACCOUNT_HOUR = 3;
export const MAX_PER_ADDRESS_HOUR = 10;
/** The reply takes at least this long, so its speed does not tell whether the account exists. */
const MIN_REPLY_MS = process.env.VITEST ? 0 : 2_000;
const REQUESTED = 'auth.password_reset_requested';
const HOUR = 3_600_000;

type ResetUser = Pick<typeof users.$inferSelect, 'id' | 'email' | 'passwordHash'>;
interface Meta {
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string;
}
const invalidLink = () => new HttpError(400, 'invalid_reset_link', 'This link has expired or was already used. Ask for a new one on the sign-in page.');

function sign(user: ResetUser, expires: string, env: NodeJS.ProcessEnv): Buffer {
  const secret = `${env.DATABASE_URL ?? ''}|${env.RESEND_API_KEY ?? ''}`;
  if (secret.length < 8) throw new HttpError(503, 'service_unavailable', 'Password reset is not configured on the server.');
  return createHmac('sha256', secret).update(['password-reset', user.id, user.email.toLowerCase(), expires, user.passwordHash].join('\n')).digest();
}
export const createResetToken = (user: ResetUser, now = new Date(), env: NodeJS.ProcessEnv = process.env): string => {
  const expires = (now.getTime() + RESET_MINUTES * 60_000).toString(36);
  return `${user.id}.${expires}.${sign(user, expires, env).toString('base64url')}`;
};

/** Sends the link when the address belongs to an active Admin. The caller always gets the same answer. */
export async function requestPasswordReset(db: Database, email: string, meta: Meta, now = new Date(), env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const base = appBaseUrl(env);
  if (!emailConfigured(env) || !base) throw new HttpError(503, 'service_unavailable', 'Password reset by e-mail is not configured on the server.');
  const wait = new Promise((r) => setTimeout(r, MIN_REPLY_MS));
  const since = new Date(now.getTime() - HOUR);
  const count = async (where: ReturnType<typeof eq>) =>
    (await db.select({ n: sql<number>`count(*)::int` }).from(activityLogs).where(and(eq(activityLogs.action, REQUESTED), gt(activityLogs.createdAt, since), where)))[0]?.n ?? 0;
  if (meta.ipAddress && (await count(eq(activityLogs.ipAddress, meta.ipAddress))) >= MAX_PER_ADDRESS_HOUR) throw tooManyRequests('Too many requests. Please try again in an hour.');

  const [user] = await db.select().from(users).where(eq(sql`lower(${users.email})`, email.toLowerCase())).limit(1);
  const target = user?.role === 'ADMIN' && user.isActive ? user : null;
  const recent = target ? await count(eq(activityLogs.entityId, target.id)) : 0;
  const send = !!target && recent < MAX_PER_ACCOUNT_HOUR;
  const audit = (action: string, metadata: Record<string, unknown>) =>
    recordActivity(db, { actorUserId: user?.id ?? null, actorRole: user?.role ?? null, action, entityType: 'user', entityId: user?.id ?? null, metadata, ...meta });
  await audit(REQUESTED, { outcome: send ? 'link' : target ? 'too_many' : user ? 'not_an_active_admin' : 'unknown_account' });
  if (send) {
    try {
      await sendPasswordResetLink({ to: target.email, name: target.displayName, minutes: RESET_MINUTES, link: `${base}/reset-password#token=${createResetToken(target, now, env)}` }, env);
    } catch (err) {
      // The person is not told (that would reveal the account); it is in the server log and the activity log.
      const message = (err instanceof Error ? err.message : 'unknown error').slice(0, 300);
      console.error(`[password-reset] mail failed: ${message}`);
      await audit('auth.password_reset_mail_failed', { error: message });
    }
  }
  await wait;
}

/** Sets the new password when the link is genuine, not expired and not used. Signs the account out everywhere. */
export async function resetPasswordWithToken(db: Database, token: string, newPassword: string, meta: Meta, now = new Date(), env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const [id, expires, signature] = token.split('.');
  if (!id || !expires || !signature || !/^[0-9a-f-]{36}$/.test(id) || !/^[0-9a-z]{1,12}$/.test(expires) || !(parseInt(expires, 36) > now.getTime())) throw invalidLink();
  const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!user || user.role !== 'ADMIN' || !user.isActive) throw invalidLink();
  const given = Buffer.from(signature, 'base64url');
  const want = sign(user, expires, env);
  if (given.length !== want.length || !timingSafeEqual(given, want)) throw invalidLink();

  const passwordHash = await hashPassword(newPassword);
  const changed = await db
    .update(users)
    .set({ passwordHash, mustChangePassword: false, passwordChangedAt: now, failedLoginCount: 0, lockedUntil: null, updatedAt: now })
    .where(and(eq(users.id, user.id), eq(users.passwordHash, user.passwordHash), eq(users.isActive, true))) // the same link twice at the same moment: only one wins
    .returning({ id: users.id });
  if (!changed.length) throw invalidLink();
  await db.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)));
  await recordActivity(db, { actorUserId: user.id, actorRole: user.role, action: 'auth.password_reset', entityType: 'user', entityId: user.id, ...meta });
}
