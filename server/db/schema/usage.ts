import { bigint, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { pk } from './columns.js';

/**
 * What each kind of request makes the database send to the app, added up per hour. One row per hour, HTTP method, route (ids replaced by
 * ":id"), page the user was on, and who (admin / vendor). `db_bytes` is the app's own estimate of the result data read from Neon, so it
 * approximates (and does not equal) Neon's meter. No foreign keys; writing it is best effort and never blocks a request.
 */
export const networkUsage = pgTable(
  'network_usage',
  {
    id: pk(),
    bucket: timestamp('bucket', { withTimezone: true }).notNull(),
    method: text('method').notNull(),
    route: text('route').notNull(),
    page: text('page').notNull().default(''),
    actor: text('actor').notNull().default('admin'),
    /** The worksheet the request was about (master sheet id); the all-zero id when it was not about one. */
    sheetId: uuid('sheet_id').notNull().default('00000000-0000-0000-0000-000000000000'),
    calls: integer('calls').notNull().default(0),
    queries: integer('queries').notNull().default(0),
    dbBytes: bigint('db_bytes', { mode: 'number' }).notNull().default(0),
    ms: bigint('ms', { mode: 'number' }).notNull().default(0),
    lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('network_usage_key').on(t.bucket, t.method, t.route, t.page, t.actor, t.sheetId), index('network_usage_bucket_idx').on(t.bucket)],
);

/**
 * One line per request that read something from the database, with the browser tab (one id per page load) and the page view it came
 * from. Feeds "Network graph" and "Network usage by browser tab". Only the last 30 days are kept (old lines are removed as new ones are
 * written). No foreign keys; writing it is best effort and never blocks a request.
 */
export const networkUsageEvents = pgTable(
  'network_usage_events',
  {
    id: pk(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    tabId: text('tab_id').notNull().default(''),
    viewId: text('view_id').notNull().default(''),
    page: text('page').notNull().default(''),
    method: text('method').notNull(),
    route: text('route').notNull(),
    actor: text('actor').notNull().default('admin'),
    sheetId: uuid('sheet_id').notNull().default('00000000-0000-0000-0000-000000000000'),
    queries: integer('queries').notNull().default(0),
    dbBytes: bigint('db_bytes', { mode: 'number' }).notNull().default(0),
    ms: bigint('ms', { mode: 'number' }).notNull().default(0),
  },
  (t) => [index('network_usage_events_at_idx').on(t.at), index('network_usage_events_tab_idx').on(t.tabId, t.at)],
);
