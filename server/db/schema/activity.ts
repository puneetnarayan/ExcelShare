import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { createdAt, pk, updatedAt } from './columns.js';
import { users, vendors } from './identity.js';
import { vendorWorkbooks } from './vendor.js';

/**
 * One continuous period during which a vendor had a workbook open in at least one browser tab.
 * Overlapping tabs share ONE visit, so time is never double counted. `activeMs` only grows from
 * heartbeats that reported real user activity, each capped, so it cannot be inflated by a tab
 * that is left open, a sleeping laptop or a clock change on the client (all times are server times).
 */
export const workbookVisits = pgTable(
  'workbook_visits',
  {
    id: pk(),
    vendorWorkbookId: uuid('vendor_workbook_id')
      .notNull()
      .references(() => vendorWorkbooks.id, { onDelete: 'restrict' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    openedBy: uuid('opened_by').references(() => users.id, { onDelete: 'restrict' }),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
    /** Latest heartbeat from any tab: the liveness signal used to detect timeouts. */
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    /** Active time has been credited up to here (prevents two tabs crediting the same minute twice). */
    countedUntil: timestamp('counted_until', { withTimezone: true }).notNull(),
    activeMs: bigint('active_ms', { mode: 'number' }).notNull().default(0),
    /** NULL while open. For TIMEOUT this is the last heartbeat, not the moment the sweeper noticed. */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closeReason: text('close_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    index('workbook_visits_workbook_idx').on(t.vendorWorkbookId, t.openedAt),
    index('workbook_visits_open_idx').on(t.closedAt),
    check('workbook_visits_reason_chk', sql`${t.closeReason} is null or ${t.closeReason} in ('CLOSED','TIMEOUT')`),
    check('workbook_visits_active_chk', sql`${t.activeMs} >= 0`),
  ],
);

/** One browser tab (identified by a random per-tab id) inside a visit. */
export const workbookSessions = pgTable(
  'workbook_sessions',
  {
    id: pk(),
    visitId: uuid('visit_id')
      .notNull()
      .references(() => workbookVisits.id, { onDelete: 'restrict' }),
    vendorWorkbookId: uuid('vendor_workbook_id')
      .notNull()
      .references(() => vendorWorkbooks.id, { onDelete: 'restrict' }),
    clientId: text('client_id').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'restrict' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [
    unique('workbook_sessions_tab_uq').on(t.vendorWorkbookId, t.clientId),
    index('workbook_sessions_visit_idx').on(t.visitId),
  ],
);

/** Admin-configured "remind me if this vendor has not opened this workbook for N days". */
export const workbookReminderSettings = pgTable(
  'workbook_reminder_settings',
  {
    vendorWorkbookId: uuid('vendor_workbook_id')
      .primaryKey()
      .references(() => vendorWorkbooks.id, { onDelete: 'restrict' }),
    enabled: boolean('enabled').notNull().default(true),
    days: integer('days').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'restrict' }),
    updatedAt: updatedAt(),
  },
  (t) => [check('workbook_reminder_days_chk', sql`${t.days} between 1 and 365`)],
);

/**
 * Every notification attempt. `dedupeKey` is UNIQUE: the row is inserted BEFORE sending, so two
 * concurrent requests (or a retried cron run) can never both send the same notification.
 */
export const notificationLog = pgTable(
  'notification_log',
  {
    id: pk(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    type: text('type').notNull(),
    vendorWorkbookId: uuid('vendor_workbook_id').references(() => vendorWorkbooks.id, { onDelete: 'restrict' }),
    visitId: uuid('visit_id').references(() => workbookVisits.id, { onDelete: 'restrict' }),
    subject: text('subject').notNull(),
    /** Rendered message, kept so a failed send can be retried exactly as composed. */
    html: text('html').notNull(),
    text: text('text').notNull(),
    status: text('status').notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    providerId: text('provider_id'),
    createdAt: createdAt(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('notification_log_workbook_idx').on(t.vendorWorkbookId, t.createdAt),
    index('notification_log_status_idx').on(t.status),
    check('notification_log_status_chk', sql`${t.status} in ('PENDING','SENT','FAILED','SKIPPED')`),
  ],
);
