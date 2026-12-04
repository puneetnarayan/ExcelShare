import { eq, sql } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { burnPasswordCheck, hashPassword, needsRehash, verifyPassword } from '../auth/password.js';
import { createSession, type SessionMeta } from '../auth/session.js';
import type { Database } from '../db/client.js';
import { users, vendorMembers, vendors } from '../db/schema/index.js';
import { HttpError, tooManyRequests } from '../http/errors.js';
import { recordActivity } from './audit.js';

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;

const invalidCredentials = () => new HttpError(401, 'invalid_credentials', 'Invalid email or password');

interface LoginMeta extends SessionMeta {
  requestId: string;
}

/**
 * Verifies credentials and opens a session.
 * - Same error for unknown email / wrong password / inactive account (no enumeration).
 * - Temporary lockout after repeated failures (trade-off: an attacker can lock a known
 *   address for 15 minutes; chosen over unlimited online guessing).
 * - Every outcome is written to activity_logs.
 */
export async function login(db: Database, email: string, password: string, meta: LoginMeta, now = new Date()) {
  const [user] = await db.select().from(users).where(eq(sql`lower(${users.email})`, email.toLowerCase())).limit(1);

  const audit = (action: string, extra?: Record<string, unknown>) =>
    recordActivity(db, {
      actorUserId: user?.id ?? null,
      actorRole: user?.role ?? null,
      action,
      entityType: 'user',
      entityId: user?.id ?? null,
      metadata: extra,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });

  if (!user) {
    await burnPasswordCheck(password);
    await audit('auth.login_failed', { reason: 'unknown_account' });
    throw invalidCredentials();
  }

  if (user.lockedUntil && user.lockedUntil > now) {
    await audit('auth.login_blocked', { reason: 'locked' });
    throw tooManyRequests();
  }

  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok || !user.isActive) {
    const failures = user.failedLoginCount + 1;
    const lock = failures >= MAX_FAILED_LOGINS;
    await db
      .update(users)
      .set({ failedLoginCount: lock ? 0 : failures, lockedUntil: lock ? new Date(now.getTime() + LOCKOUT_MS) : user.lockedUntil })
      .where(eq(users.id, user.id));
    await audit('auth.login_failed', { reason: ok ? 'inactive' : 'bad_password', locked: lock });
    throw invalidCredentials();
  }

  // Resolve vendor affiliation; a vendor role without an ACTIVE vendor cannot sign in.
  const [membership] = await db
    .select({ id: vendors.id, code: vendors.code, name: vendors.name, status: vendors.status })
    .from(vendorMembers)
    .innerJoin(vendors, eq(vendors.id, vendorMembers.vendorId))
    .where(eq(vendorMembers.userId, user.id))
    .limit(1);
  if (user.role !== 'ADMIN' && membership?.status !== 'ACTIVE') {
    await audit('auth.login_failed', { reason: 'vendor_unavailable' });
    throw invalidCredentials();
  }

  const updates: Partial<typeof users.$inferInsert> = { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now };
  if (needsRehash(user.passwordHash)) updates.passwordHash = await hashPassword(password);
  await db.update(users).set(updates).where(eq(users.id, user.id));

  const session = await createSession(db, user.id, meta, now);
  await audit('auth.login_success');

  const sessionUser: SessionUser = {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    vendor: membership ? { id: membership.id, code: membership.code, name: membership.name } : null,
  };
  return { user: sessionUser, token: session.token, expiresAt: session.expiresAt };
}
