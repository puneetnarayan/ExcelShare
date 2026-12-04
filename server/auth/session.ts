import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { sessions, users, vendorMembers, vendors } from '../db/schema/index.js';
import type { SessionUser } from '../../shared/schemas/auth.js';

export const SESSION_IDLE_MS = 8 * 60 * 60 * 1000; // sliding idle timeout: 8 hours
export const SESSION_ABSOLUTE_MS = 7 * 24 * 60 * 60 * 1000; // hard cap: 7 days
const TOUCH_INTERVAL_MS = 5 * 60 * 1000; // avoid a write on every request

export const generateSessionToken = (): string => randomBytes(32).toString('base64url');
export const hashSessionToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export interface SessionMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

export async function createSession(
  db: Database,
  userId: string,
  meta: SessionMeta,
  now = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  const token = generateSessionToken();
  const absolute = new Date(now.getTime() + SESSION_ABSOLUTE_MS);
  const expiresAt = new Date(Math.min(now.getTime() + SESSION_IDLE_MS, absolute.getTime()));
  await db.insert(sessions).values({
    userId,
    tokenHash: hashSessionToken(token),
    expiresAt,
    absoluteExpiresAt: absolute,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent?.slice(0, 400) ?? null,
  });
  return { token, expiresAt };
}

export interface AuthContext {
  user: SessionUser;
  sessionId: string;
}

/**
 * Resolves a raw cookie token to the authenticated user, or null.
 * Rejects revoked/expired sessions, deactivated users and suspended/archived vendors.
 */
export async function validateSession(db: Database, token: string, now = new Date()): Promise<AuthContext | null> {
  if (!token || token.length > 200) return null;
  const rows = await db
    .select({
      sessionId: sessions.id,
      expiresAt: sessions.expiresAt,
      absoluteExpiresAt: sessions.absoluteExpiresAt,
      lastSeenAt: sessions.lastSeenAt,
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
      isActive: users.isActive,
      mustChangePassword: users.mustChangePassword,
      vendorId: vendors.id,
      vendorCode: vendors.code,
      vendorName: vendors.name,
      vendorStatus: vendors.status,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(vendorMembers, eq(vendorMembers.userId, users.id))
    .leftJoin(vendors, eq(vendors.id, vendorMembers.vendorId))
    .where(and(eq(sessions.tokenHash, hashSessionToken(token)), isNull(sessions.revokedAt)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  if (row.expiresAt <= now || row.absoluteExpiresAt <= now) return null;
  if (!row.isActive) return null;

  const isVendorRole = row.role !== 'ADMIN';
  // A vendor user must be linked to an ACTIVE vendor; an unlinked vendor role is invalid.
  if (isVendorRole && (!row.vendorId || row.vendorStatus !== 'ACTIVE')) return null;

  if (now.getTime() - row.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    const next = new Date(Math.min(now.getTime() + SESSION_IDLE_MS, row.absoluteExpiresAt.getTime()));
    await db.update(sessions).set({ lastSeenAt: now, expiresAt: next }).where(eq(sessions.id, row.sessionId));
  }

  return {
    sessionId: row.sessionId,
    user: {
      id: row.userId,
      email: row.email,
      displayName: row.displayName,
      role: row.role,
      vendor: row.vendorId && row.vendorCode && row.vendorName
        ? { id: row.vendorId, code: row.vendorCode, name: row.vendorName }
        : null,
      mustChangePassword: row.mustChangePassword,
    },
  };
}

export async function revokeSession(db: Database, sessionId: string): Promise<void> {
  await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
}

export async function revokeAllUserSessions(db: Database, userId: string): Promise<void> {
  await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}
