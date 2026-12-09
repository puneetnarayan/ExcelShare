import type { UserRole } from '../../shared/constants.js';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { forbidden } from '../http/errors.js';

/**
 * Central, deny-by-default permission matrix. Authorization is decided HERE, on the
 * server, from the role stored in the database - never from anything the client sends.
 * Resource-level checks (e.g. "is this YOUR vendor's workbook?") live in vendor-access.ts.
 */
export const PERMISSIONS = {
  'dashboard:read': ['ADMIN'],
  'settings:write': ['ADMIN'],
  'users:manage': ['ADMIN'],
  'departments:manage': ['ADMIN'],
  'vendors:read': ['ADMIN'],
  'vendors:write': ['ADMIN'],
  'categories:read': ['ADMIN'],
  'categories:write': ['ADMIN'],
  'masterWorkbooks:read': ['ADMIN'],
  'masterWorkbooks:write': ['ADMIN'],
  'assignments:write': ['ADMIN'],
  'submissions:review': ['ADMIN'],
  'vendorWorkbooks:adminEdit': ['ADMIN'],
  'comparison:read': ['ADMIN'],
  'export:run': ['ADMIN'],
  'activity:read': ['ADMIN'],
  'reports:read': ['ADMIN'],
  'activity:write': ['ADMIN'],
  'vendorActivity:track': ['VENDOR_ADMIN', 'VENDOR_MEMBER'],
  'auditLogs:read': ['ADMIN'],
  'vendorUsers:manage': ['ADMIN', 'VENDOR_ADMIN'],
  'vendorWorkbooks:read': ['ADMIN', 'VENDOR_ADMIN', 'VENDOR_MEMBER'],
  'vendorResponses:write': ['VENDOR_ADMIN', 'VENDOR_MEMBER'],
  'vendorWorkbooks:submit': ['VENDOR_ADMIN', 'VENDOR_MEMBER'],
} as const satisfies Record<string, readonly UserRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: UserRole, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly UserRole[]).includes(role);
}

export function requirePermission(user: SessionUser, permission: Permission): void {
  if (!can(user.role, permission)) throw forbidden();
}
