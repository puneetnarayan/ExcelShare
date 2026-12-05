import { z } from 'zod';
import { emailSchema, newPasswordSchema } from './auth.js';

export const setupAdminSchema = z
  .object({
    setupSecret: z.string().min(1, 'Setup secret is required').max(512),
    displayName: z.string().trim().min(2, 'Enter the Admin name').max(200),
    email: emailSchema,
    password: newPasswordSchema,
    confirmPassword: z.string().max(512),
  })
  .refine((v) => v.password === v.confirmPassword, { path: ['confirmPassword'], message: 'Passwords do not match' });
export type SetupAdminInput = z.infer<typeof setupAdminSchema>;

export type SetupStatus =
  | { available: true }
  | { available: false; reason: 'completed' | 'not_configured' | 'database_not_ready' };
