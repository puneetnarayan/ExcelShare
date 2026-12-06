import { z } from 'zod';
import { emailSchema } from './auth.js';
import { MAX_CC_EMAILS } from '../emails.js';

/** Max vendors per request keeps one assignment inside a single short transaction. */
export const MAX_VENDORS_PER_ASSIGNMENT = 50;

export const assignVendorsSchema = z.object({
  vendorIds: z.array(z.uuid()).min(1, 'Select at least one vendor').max(MAX_VENDORS_PER_ASSIGNMENT),
});
export type AssignVendorsInput = z.infer<typeof assignVendorsSchema>;

export const assignmentCcSchema = z.object({ ccEmails: z.array(emailSchema).max(MAX_CC_EMAILS, `At most ${MAX_CC_EMAILS} Cc addresses`) });
export type AssignmentCcInput = z.infer<typeof assignmentCcSchema>;

export interface AssignableVendor {
  id: string;
  code: string;
  name: string;
  status: string;
  assigned: boolean;
}
export interface AssignmentRow {
  assignmentId: string;
  vendorId: string;
  vendorCode: string;
  vendorName: string;
  vendorStatus: string;
  /** The vendor's configured e-mail: the To address of e-mails about this workbook. */
  vendorContactEmail: string | null;
  /** Cc addresses (comma-separated in the UI). */
  ccEmails: string[];
  assignmentStatus: string;
  assignedAt: string;
  vendorWorkbookId: string;
  workbookCode: string;
  fileName: string;
  workbookStatus: string;
  lastActivityAt: string | null;
  sheetCount: number;
  submission: { round: number; status: string; submittedAt: string; reviewedAt: string | null } | null;
}
export interface AssignmentOverview {
  masterWorkbookId: string;
  categoryCode: string;
  categoryName: string;
  vendors: AssignableVendor[];
  assignments: AssignmentRow[];
}
export interface AssignVendorsResult extends AssignmentOverview {
  results: { vendorId: string; outcome: 'created' | 'reactivated' | 'unchanged'; workbookCode: string; sheetsAdded: number }[];
}

/** One vendor workbook as listed on the vendor's own page in the Vendors tab. */
export interface VendorWorkbookRow {
  vendorWorkbookId: string;
  workbookCode: string;
  fileName: string;
  workbookStatus: string;
  assignmentStatus: string;
  masterWorkbookId: string;
  masterName: string;
  masterStatus: string;
  categoryCode: string;
  categoryName: string;
  lastActivityAt: string | null;
  assignedAt: string;
  sheetCount: number;
  submission: { round: number; status: string; submittedAt: string; reviewedAt: string | null } | null;
}
