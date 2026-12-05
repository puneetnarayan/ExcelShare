/**
 * Domain constants shared by the browser bundle and the server.
 * These are the single source of truth for database enums and Zod validation.
 * This file must stay free of server-only imports.
 */
export const USER_ROLES = ['ADMIN', 'VENDOR_ADMIN', 'VENDOR_MEMBER'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const VENDOR_STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
export type VendorStatus = (typeof VENDOR_STATUSES)[number];

/** Generic lifecycle for catalogue records (departments, categories). */
export const RECORD_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

export const WORKBOOK_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type WorkbookStatus = (typeof WORKBOOK_STATUSES)[number];

/** CURRENCY and LONG_TEXT were added in migration 0003 (additive enum values). */
export const COLUMN_DATA_TYPES = ['TEXT', 'NUMBER', 'DATE', 'BOOLEAN', 'SELECT', 'CURRENCY', 'LONG_TEXT'] as const;
export type ColumnDataType = (typeof COLUMN_DATA_TYPES)[number];

/** Who may enter data in a column: the Admin (master content) or the vendor (response). */
export const COLUMN_OWNERS = ['MASTER', 'VENDOR'] as const;
export type ColumnOwner = (typeof COLUMN_OWNERS)[number];

export const ASSIGNMENT_STATUSES = ['ACTIVE', 'REVOKED'] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export const VENDOR_WORKBOOK_STATUSES = [
  'NOT_STARTED',
  'IN_PROGRESS',
  'SUBMITTED',
  'REOPENED',
  'ACCEPTED',
] as const;
export type VendorWorkbookStatus = (typeof VENDOR_WORKBOOK_STATUSES)[number];

export const SUBMISSION_STATUSES = ['SUBMITTED', 'REOPENED', 'ACCEPTED', 'REJECTED'] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export const SYNC_JOB_STATUSES = ['PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED'] as const;
export type SyncJobStatus = (typeof SYNC_JOB_STATUSES)[number];

export const CHANGE_SCOPES = ['MASTER', 'VENDOR'] as const;
export type ChangeScope = (typeof CHANGE_SCOPES)[number];

export const CHANGE_SOURCES = ['UI', 'IMPORT', 'SYNC', 'API', 'SYSTEM'] as const;
export type ChangeSource = (typeof CHANGE_SOURCES)[number];

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
