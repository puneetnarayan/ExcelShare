import { pgEnum } from 'drizzle-orm/pg-core';
import {
  ASSIGNMENT_STATUSES,
  CHANGE_SCOPES,
  CHANGE_SOURCES,
  COLUMN_DATA_TYPES,
  COLUMN_OWNERS,
  RECORD_STATUSES,
  SUBMISSION_STATUSES,
  SYNC_JOB_STATUSES,
  USER_ROLES,
  VENDOR_STATUSES,
  VENDOR_WORKBOOK_STATUSES,
  WORKBOOK_STATUSES,
} from '../../../shared/constants.js';

export const userRole = pgEnum('user_role', USER_ROLES);
export const vendorStatus = pgEnum('vendor_status', VENDOR_STATUSES);
export const recordStatus = pgEnum('record_status', RECORD_STATUSES);
export const workbookStatus = pgEnum('workbook_status', WORKBOOK_STATUSES);
export const columnDataType = pgEnum('column_data_type', COLUMN_DATA_TYPES);
export const columnOwner = pgEnum('column_owner', COLUMN_OWNERS);
export const assignmentStatus = pgEnum('assignment_status', ASSIGNMENT_STATUSES);
export const vendorWorkbookStatus = pgEnum('vendor_workbook_status', VENDOR_WORKBOOK_STATUSES);
export const submissionStatus = pgEnum('submission_status', SUBMISSION_STATUSES);
export const syncJobStatus = pgEnum('sync_job_status', SYNC_JOB_STATUSES);
export const changeScope = pgEnum('change_scope', CHANGE_SCOPES);
export const changeSource = pgEnum('change_source', CHANGE_SOURCES);
