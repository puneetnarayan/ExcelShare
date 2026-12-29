import { z } from 'zod';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, USER_ROLES } from '../constants.js';

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** Policy for NEW passwords (account creation / change). Not applied to login input. */
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`);

export const loginSchema = z.object({
  email: emailSchema,
  // Login accepts any non-empty string so policy changes never lock people out of signing in.
  password: z.string().min(1, 'Password is required').max(PASSWORD_MAX_LENGTH),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const sessionUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  role: z.enum(USER_ROLES),
  vendor: z.object({ id: z.uuid(), code: z.string(), name: z.string() }).nullable(),
  /** ADMIN accounts of one department only: that department. Absent/null for the super admin (all departments) and for vendors. */
  department: z.object({ id: z.uuid(), code: z.string(), name: z.string() }).nullable().optional(),
  /** True while the account holds an Admin-issued temporary password. */
  mustChangePassword: z.boolean(),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

/** An ADMIN not tied to one department: sees and manages every department. */
export const isSuperAdmin = (u: Pick<SessionUser, 'role' | 'department'>): boolean => u.role === 'ADMIN' && !u.department;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required').max(PASSWORD_MAX_LENGTH),
  newPassword: newPasswordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** Keep the temporary / Admin-set password as it is (only proves the user knows it). */
export const keepPasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter the password you signed in with').max(PASSWORD_MAX_LENGTH),
  keep: z.literal(true),
});
export type KeepPasswordInput = z.infer<typeof keepPasswordSchema>;

/** Admin sets (or generates) a user's password. Without `password`, a random one is generated. */
export const setPasswordSchema = z.object({
  password: newPasswordSchema.optional(),
  sendEmail: z.boolean().optional(),
});
export type SetPasswordInput = z.infer<typeof setPasswordSchema>;

/** "Forgot password?": asks for a reset link. */
export const forgotPasswordSchema = z.object({ email: emailSchema });
/** Sets a new password with the link that was mailed. */
export const resetPasswordSchema = z.object({ token: z.string().min(1).max(300), newPassword: newPasswordSchema });
