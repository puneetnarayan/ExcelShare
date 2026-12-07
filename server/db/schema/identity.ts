import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { archivedAt, createdAt, pk, updatedAt } from './columns.js';
import { recordStatus, userRole, vendorStatus } from './enums.js';

export const departments = pgTable(
  'departments',
  {
    id: pk(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    status: recordStatus('status').notNull().default('ACTIVE'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [uniqueIndex('departments_code_lower_uq').on(sql`lower(${t.code})`)],
);

/**
 * Application accounts. Authentication data lives here; vendor affiliation is in
 * `vendor_members` (ADMIN users have no membership row, vendor roles have exactly one).
 */
export const users = pgTable(
  'users',
  {
    id: pk(),
    email: text('email').notNull(),
    /** Self-describing scrypt hash string. Plaintext passwords are never stored. */
    passwordHash: text('password_hash').notNull(),
    displayName: text('display_name').notNull(),
    role: userRole('role').notNull(),
    /** ADMIN accounts only: NULL = super admin (all departments); set = administrator of that department only. */
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'restrict' }),
    isActive: boolean('is_active').notNull().default(true),
    /** True while the user holds an Admin-issued temporary password; blocks everything but the change-password flow. */
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    passwordChangedAt: timestamp('password_changed_at', { withTimezone: true }),
    failedLoginCount: integer('failed_login_count').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('users_email_lower_uq').on(sql`lower(${t.email})`),
    check('users_failed_login_count_chk', sql`${t.failedLoginCount} >= 0`),
  ],
);

export const vendors = pgTable(
  'vendors',
  {
    id: pk(),
    /** Short code used in generated workbook names, e.g. ABB. */
    code: text('code').notNull(),
    name: text('name').notNull(),
    /** The department this vendor works with (vendors are separate per department). */
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'restrict' }),
    legalName: text('legal_name'),
    contactEmail: text('contact_email'),
    phone: text('phone'),
    notes: text('notes'),
    status: vendorStatus('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    // The same code may exist in different departments (the same company working with several departments).
    uniqueIndex('vendors_dept_code_lower_uq').on(t.departmentId, sql`lower(${t.code})`),
    index('vendors_status_idx').on(t.status),
    index('vendors_department_idx').on(t.departmentId),
    check('vendors_code_chk', sql`${t.code} ~ '^[A-Za-z0-9_]{2,32}$'`),
  ],
);

/** Vendor <-> user affiliation. A user belongs to at most one vendor (unique user_id). */
export const vendorMembers = pgTable(
  'vendor_members',
  {
    id: pk(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('vendor_members_user_uq').on(t.userId), index('vendor_members_vendor_idx').on(t.vendorId)],
);

/**
 * Server-side sessions. Only the SHA-256 of the random token is stored, so a database
 * leak does not yield usable session cookies.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    /** Sliding idle expiry. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Hard cap regardless of activity. */
    absoluteExpiresAt: timestamp('absolute_expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_uq').on(t.tokenHash),
    index('sessions_user_idx').on(t.userId),
    index('sessions_expires_idx').on(t.expiresAt),
  ],
);
