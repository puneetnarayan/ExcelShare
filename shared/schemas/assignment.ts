import { z } from 'zod';
import { emailSchema } from './auth.js';
import { MAX_CC_EMAILS } from '../emails.js';

/** Max vendors per request keeps one assignment inside a single short transaction. */
export const MAX_VENDORS_PER_ASSIGNMENT = 50;

/** Default colours: cells a vendor changes after allotment, and cells changed by anyone else (e.g. the Admin). */
export const DEFAULT_VENDOR_CHANGE_COLOUR = '#fff9c4';
/** The earlier default (light magenta). Files allotted with it keep working but now show the new default, very light yellow. */
export const LEGACY_VENDOR_CHANGE_COLOUR = '#f5c2ee';
export const resolveChangeColour = (stored: string | null | undefined): string => (!stored || stored.toLowerCase() === LEGACY_VENDOR_CHANGE_COLOUR ? DEFAULT_VENDOR_CHANGE_COLOUR : stored);
export const OTHER_CHANGE_COLOUR = '#fecaca';
/** Pastel choices offered to the Admin when a file is first allotted. */
export const CHANGE_COLOUR_CHOICES = [
  { name: 'Very light yellow (default)', hex: DEFAULT_VENDOR_CHANGE_COLOUR },
  { name: 'Light blue', hex: '#bfdbfe' },
  { name: 'Light green', hex: '#bbf7d0' },
  { name: 'Light purple', hex: '#ddd6fe' },
  { name: 'Light orange', hex: '#fed7aa' },
  { name: 'Light teal', hex: '#99f6e4' },
] as const;

export const assignVendorsSchema = z.object({
  vendorIds: z.array(z.uuid()).min(1, 'Select at least one vendor').max(MAX_VENDORS_PER_ASSIGNMENT),
  /** The vendor users (by account) who may open the workbook. Each must belong to one of the chosen vendors. */
  userIds: z.array(z.uuid()).max(500).optional(),
  /** Colour for the cells the vendor changes later. Used only when the file is first allotted. */
  changeColour: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #fff9c4').optional(),
});
export type AssignVendorsInput = z.infer<typeof assignVendorsSchema>;

export const assignmentCcSchema = z.object({ ccEmails: z.array(emailSchema).max(MAX_CC_EMAILS, `At most ${MAX_CC_EMAILS} Cc addresses`) });
export type AssignmentCcInput = z.infer<typeof assignmentCcSchema>;

/** Replaces the set of users who may open one vendor workbook. */
export const assignmentUsersSchema = z.object({ userIds: z.array(z.uuid()).max(500) });
export type AssignmentUsersInput = z.infer<typeof assignmentUsersSchema>;

export interface AssignableUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  isActive: boolean;
}
export interface AssignableVendor {
  id: string;
  code: string;
  name: string;
  status: string;
  assigned: boolean;
  /** Every sign-in account of this vendor, so workbooks can be allotted to individual e-mails. */
  users: AssignableUser[];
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
  /** Colour (hex) of the cells this vendor changes. */
  changeColour: string;
  /** The users who can open this workbook (only they see it on the vendor side). */
  users: AssignableUser[];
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
