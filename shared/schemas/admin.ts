import { z } from 'zod';
import { RECORD_STATUSES, VENDOR_STATUSES } from '../constants.js';
import { emailSchema, newPasswordSchema } from './auth.js';
import { createVendorSchema } from './vendor.js';

const optionalText = (max: number) =>
  z.string().trim().max(max).transform((v) => (v === '' ? null : v)).nullable().optional();

const VENDOR_USER_ROLES = ['VENDOR_ADMIN', 'VENDOR_MEMBER'] as const;

export const updateVendorSchema = createVendorSchema
  .omit({ contactEmail: true })
  .partial()
  .extend({
    legalName: optionalText(300),
    phone: optionalText(50),
    notes: optionalText(2000),
    contactEmail: z.union([emailSchema, z.literal('').transform(() => null)]).nullable().optional(),
    status: z.enum(VENDOR_STATUSES).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to change');
export type UpdateVendorInput = z.infer<typeof updateVendorSchema>;

/** Create a vendor and, optionally, its first login in ONE step: either both are created or neither. */
export const createVendorWithLoginSchema = createVendorSchema.extend({
  login: z
    .object({
      email: emailSchema,
      displayName: z.string().trim().min(2, 'Enter the user name (at least 2 characters)').max(200),
      password: newPasswordSchema.optional(),
    })
    .optional(),
});
export type CreateVendorWithLoginInput = z.infer<typeof createVendorWithLoginSchema>;

export const vendorListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(VENDOR_STATUSES).optional(),
});

/** Admin creates a vendor user; the server generates the temporary password. */
export const createVendorUserSchema = z.object({
  email: emailSchema,
  displayName: z.string().trim().min(2).max(200),
  role: z.enum(VENDOR_USER_ROLES).default('VENDOR_MEMBER'),
  /** Optional: an Admin-chosen first password. Omitted = the server generates one. Either way the user must change it at first login. */
  password: newPasswordSchema.optional(),
});
export type CreateVendorUserInput = z.infer<typeof createVendorUserSchema>;

export const updateUserSchema = z
  .object({
    displayName: z.string().trim().min(2).max(200).optional(),
    email: emailSchema.optional(),
    role: z.enum(VENDOR_USER_ROLES).optional(),
    isActive: z.boolean().optional(),
    /** Move the user to a different vendor. */
    vendorId: z.uuid().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to change');
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

const categoryCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_]{2,32}$/, 'Use 2-32 characters: A-Z, 0-9 and underscore');

export const createCategorySchema = z.object({
  code: categoryCode,
  name: z.string().trim().min(2).max(200),
  description: optionalText(1000),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = z
  .object({
    code: categoryCode.optional(),
    name: z.string().trim().min(2).max(200).optional(),
    description: optionalText(1000),
    status: z.enum(RECORD_STATUSES).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to change');
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

// ---- response shapes shared with the UI --------------------------------------------------
export interface AdminVendor {
  id: string;
  code: string;
  name: string;
  legalName: string | null;
  contactEmail: string | null;
  phone: string | null;
  notes: string | null;
  status: (typeof VENDOR_STATUSES)[number];
  createdAt: string;
  userCount: number;
  activeUserCount: number;
  workbookCount: number;
  /** Short list for the vendors table (list endpoint only). */
  workbooks?: { id: string; code: string; status: string }[];
}
export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  role: 'ADMIN' | 'VENDOR_ADMIN' | 'VENDOR_MEMBER';
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  vendorId: string | null;
  createdAt: string;
}
export interface AdminCategory {
  id: string;
  code: string;
  name: string;
  description: string | null;
  status: (typeof RECORD_STATUSES)[number];
  workbookCount: number;
  createdAt: string;
}
export interface AdminMasterWorkbook {
  id: string;
  code: string;
  name: string;
  description: string | null;
  status: string;
  currentVersion: number;
  categoryId: string;
  categoryCode: string;
  categoryName: string;
  departmentName?: string;
  sheetCount: number;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}
export interface AdminDashboard {
  vendors: { total: number; active: number };
  users: { total: number; active: number; vendorUsers: number };
  categories: { total: number; active: number };
  masterWorkbooks: { total: number };
  recentActivities: { id: string; action: string; entityType: string; actor: string | null; createdAt: string }[];
}
