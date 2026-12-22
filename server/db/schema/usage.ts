import { bigint, index, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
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
    calls: integer('calls').notNull().default(0),
    queries: integer('queries').notNull().default(0),
    dbBytes: bigint('db_bytes', { mode: 'number' }).notNull().default(0),
    ms: bigint('ms', { mode: 'number' }).notNull().default(0),
    lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('network_usage_key').on(t.bucket, t.method, t.route, t.page, t.actor), index('network_usage_bucket_idx').on(t.bucket)],
);
