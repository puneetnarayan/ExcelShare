import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, pk } from './columns.js';
import { submissionStatus, syncJobStatus } from './enums.js';
import { users } from './identity.js';
import { masterWorkbooks } from './master.js';
import { vendorWorkbooks } from './vendor.js';

/** One row per submission round of a vendor workbook (reopen starts a new round). */
export const submissions = pgTable(
  'submissions',
  {
    id: pk(),
    vendorWorkbookId: uuid('vendor_workbook_id')
      .notNull()
      .references(() => vendorWorkbooks.id, { onDelete: 'restrict' }),
    roundNumber: integer('round_number').notNull().default(1),
    status: submissionStatus('status').notNull().default('SUBMITTED'),
    /** Master schema version the vendor was responding to when submitting. */
    syncedVersion: integer('synced_version').notNull(),
    submittedBy: uuid('submitted_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'restrict' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewComment: text('review_comment'),
    reopenedBy: uuid('reopened_by').references(() => users.id, { onDelete: 'restrict' }),
    reopenedAt: timestamp('reopened_at', { withTimezone: true }),
    reopenReason: text('reopen_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('submissions_workbook_round_uq').on(t.vendorWorkbookId, t.roundNumber),
    index('submissions_status_idx').on(t.status),
    check('submissions_round_chk', sql`${t.roundNumber} > 0`),
  ],
);

/**
 * Durable work queue for propagating a published master version to vendor workbooks.
 * - Idempotent: `idempotency_key` is unique, and at most one job exists per
 *   (vendor_workbook, target_version); re-enqueueing is a no-op.
 * - Retryable: `attempts`/`max_attempts`, `last_error`, and a lease (`locked_until`)
 *   so a crashed worker's job becomes claimable again.
 */
export const syncJobs = pgTable(
  'sync_jobs',
  {
    id: pk(),
    masterWorkbookId: uuid('master_workbook_id')
      .notNull()
      .references(() => masterWorkbooks.id, { onDelete: 'restrict' }),
    /** NULL = fan-out job covering every active vendor workbook of the master. */
    vendorWorkbookId: uuid('vendor_workbook_id').references(() => vendorWorkbooks.id, { onDelete: 'restrict' }),
    targetVersion: integer('target_version').notNull(),
    status: syncJobStatus('status').notNull().default('PENDING'),
    idempotencyKey: text('idempotency_key').notNull(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    lastError: text('last_error'),
    lockedBy: text('locked_by'),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    runAfter: timestamp('run_after', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    result: jsonb('result').$type<Record<string, unknown>>(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('sync_jobs_idempotency_uq').on(t.idempotencyKey),
    uniqueIndex('sync_jobs_workbook_version_uq')
      .on(t.vendorWorkbookId, t.targetVersion)
      .where(sql`${t.vendorWorkbookId} is not null`),
    index('sync_jobs_claim_idx').on(t.status, t.runAfter),
    index('sync_jobs_master_idx').on(t.masterWorkbookId),
    check('sync_jobs_attempts_chk', sql`${t.attempts} >= 0 and ${t.maxAttempts} > 0`),
  ],
);
