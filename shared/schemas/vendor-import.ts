import { z } from 'zod';

/** One line of the vendor sheet: a vendor, and optionally one of its users. Lines with the same vendor code belong to the same vendor. */
export const IMPORT_ROW_FIELDS = ['code', 'name', 'legalName', 'contactEmail', 'phone', 'notes', 'userName', 'userEmail', 'userRole'] as const;

export const vendorImportRowSchema = z.object({
  /** 1-based row number in the uploaded sheet, so problems can be reported against the file. */
  row: z.number().int().min(1),
  code: z.string().max(100).default(''),
  name: z.string().max(300).default(''),
  legalName: z.string().max(400).default(''),
  contactEmail: z.string().max(300).default(''),
  phone: z.string().max(100).default(''),
  notes: z.string().max(3000).default(''),
  userName: z.string().max(300).default(''),
  userEmail: z.string().max(300).default(''),
  userRole: z.string().max(40).default(''),
});
export type VendorImportRow = z.infer<typeof vendorImportRowSchema>;

/** Real imports are limited per request (every new login is hashed); the browser sends larger files in several requests. */
export const MAX_IMPORT_ROWS_APPLY = 100;
export const MAX_IMPORT_ROWS_PREVIEW = 3000;

export const vendorImportRequestSchema = z.object({
  dryRun: z.boolean().default(true),
  rows: z.array(vendorImportRowSchema).min(1, 'The file has no vendor rows').max(MAX_IMPORT_ROWS_PREVIEW),
});
export type VendorImportRequest = z.infer<typeof vendorImportRequestSchema>;

export interface VendorImportIssue {
  row: number;
  message: string;
}
export interface VendorImportResult {
  dryRun: boolean;
  /** New vendors that were (or, in a preview, would be) created. */
  vendorsCreated: number;
  /** Vendor codes already present in this department; left unchanged. */
  vendorsExisting: number;
  usersCreated: number;
  /** Users skipped: e-mail already has an account, repeated in the file, or invalid. */
  usersSkipped: number;
  issues: VendorImportIssue[];
  /** Temporary passwords of the logins created now. Shown once, never stored. Empty in a preview. */
  logins: { vendorCode: string; email: string; displayName: string; password: string }[];
}

/** One line of the exported directory (the same layout the importer reads). */
export interface VendorDirectoryRow {
  department: string;
  code: string;
  name: string;
  legalName: string;
  contactEmail: string;
  phone: string;
  notes: string;
  status: string;
  userName: string;
  userEmail: string;
  userRole: string;
  userActive: string;
}
