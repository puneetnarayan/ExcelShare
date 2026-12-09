import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { burnPasswordCheck, hashPassword, needsRehash, verifyPassword } from '../auth/password.js';
import { createSession, type SessionMeta } from '../auth/session.js';
import type { Database } from '../db/client.js';
import { departments, sessions, users, vendorMembers, vendors } from '../db/schema/index.js';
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
    .select({ id: vendors.id, code: vendors.code, name: vendors.name, status: vendors.status, departmentId: vendors.departmentId })
    .from(vendorMembers)
    .innerJoin(vendors, eq(vendors.id, vendorMembers.vendorId))
    .where(eq(vendorMembers.userId, user.id))
    .limit(1);
  if (user.role !== 'ADMIN' && membership?.status !== 'ACTIVE') {
    await audit('auth.login_failed', { reason: 'vendor_unavailable' });
    throw invalidCredentials();
  }

  let department: SessionUser['department'] = null;
  if (user.departmentId) {
    const [d] = await db.select({ id: departments.id, code: departments.code, name: departments.name, status: departments.status }).from(departments).where(eq(departments.id, user.departmentId)).limit(1);
    if (!d || d.status !== 'ACTIVE') {
      await audit('auth.login_failed', { reason: 'department_unavailable' });
      throw invalidCredentials();
    }
    department = { id: d.id, code: d.code, name: d.name };
  } else if (user.role !== 'ADMIN' && membership?.departmentId) {
    // Vendor users: their vendor's department, shown in the header.
    const [d] = await db.select({ id: departments.id, code: departments.code, name: departments.name }).from(departments).where(eq(departments.id, membership.departmentId)).limit(1);
    if (d) department = d;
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
    department,
    mustChangePassword: user.mustChangePassword,
  };
  return { user: sessionUser, token: session.token, expiresAt: session.expiresAt };
}

/**
 * Changes the signed-in user's password. Requires the current password (which, for a
 * first login, is the Admin-issued temporary one), clears the must-change flag, ends all
 * OTHER sessions of the account and keeps the current one.
 */
export async function changePassword(
  db: Database,
  auth: { user: SessionUser; sessionId: string },
  input: { currentPassword: string; newPassword: string } | { currentPassword: string; keep: true },
  meta: LoginMeta,
  now = new Date(),
) {
  const [user] = await db.select().from(users).where(eq(users.id, auth.user.id)).limit(1);
  if (!user) throw invalidCredentials();

  const audit = (action: string, extra?: Record<string, unknown>) =>
    recordActivity(db, {
      actorUserId: user.id,
      actorRole: user.role,
      action,
      entityType: 'user',
      entityId: user.id,
      metadata: extra,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });

  if (user.lockedUntil && user.lockedUntil > now) throw tooManyRequests();
  if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
    const failures = user.failedLoginCount + 1;
    const lock = failures >= MAX_FAILED_LOGINS;
    await db
      .update(users)
      .set({ failedLoginCount: lock ? 0 : failures, lockedUntil: lock ? new Date(now.getTime() + LOCKOUT_MS) : user.lockedUntil })
      .where(eq(users.id, user.id));
    await audit('auth.password_change_failed', { locked: lock });
    throw new HttpError(400, 'invalid_current_password', 'Current password is incorrect');
  }
  if ('keep' in input) {
    // The user keeps the password the Admin set or generated: it simply stops being a "temporary" one.
    await db.update(users).set({ mustChangePassword: false, failedLoginCount: 0, lockedUntil: null, updatedAt: now }).where(eq(users.id, user.id));
    await audit('auth.password_kept');
    return { ...auth.user, mustChangePassword: false };
  }
  if (input.newPassword === input.currentPassword) {
    throw new HttpError(422, 'password_unchanged', 'New password must be different from the current password');
  }

  await db
    .update(users)
    .set({
      passwordHash: await hashPassword(input.newPassword),
      mustChangePassword: false,
      passwordChangedAt: now,
      failedLoginCount: 0,
      lockedUntil: null,
      updatedAt: now,
    })
    .where(eq(users.id, user.id));
  await db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt), ne(sessions.id, auth.sessionId)));
  await audit('auth.password_changed');
  return { ...auth.user, mustChangePassword: false };
}
