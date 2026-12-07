import { z } from 'zod';
import { emailSchema, newPasswordSchema } from './auth.js';

const departmentCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_]{2,32}$/, 'Use 2-32 characters: A-Z, 0-9 and underscore');

export const createDepartmentSchema = z.object({
  code: departmentCode,
  name: z.string().trim().min(2).max(120),
  /** Optional: first administrator of the new department (gets a temporary password). */
  admin: z.object({ email: emailSchema, displayName: z.string().trim().min(2).max(200), password: newPasswordSchema.optional() }).optional(),
});
export type CreateDepartmentInput = z.infer<typeof createDepartmentSchema>;

export const updateDepartmentSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type UpdateDepartmentInput = z.infer<typeof updateDepartmentSchema>;

export const createDepartmentAdminSchema = z.object({
  email: emailSchema,
  displayName: z.string().trim().min(2).max(200),
  password: newPasswordSchema.optional(),
});
export type CreateDepartmentAdminInput = z.infer<typeof createDepartmentAdminSchema>;

export const updateDepartmentAdminSchema = z
  .object({
    displayName: z.string().trim().min(2).max(200).optional(),
    email: emailSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type UpdateDepartmentAdminInput = z.infer<typeof updateDepartmentAdminSchema>;

export interface DepartmentRow {
  id: string;
  code: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
  vendorCount: number;
  categoryCount: number;
  workbookCount: number;
  adminCount: number;
  createdAt: string;
}
export interface DepartmentAdminRow {
  id: string;
  email: string;
  displayName: string;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}
