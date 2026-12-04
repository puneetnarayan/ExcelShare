import type {
  AdminCategory,
  AdminDashboard,
  AdminMasterWorkbook,
  AdminUser,
  AdminVendor,
} from '@shared/schemas/admin';
import { api } from '@/lib/api';

/** Typed client for the Admin-only endpoints. The server enforces every permission. */
export const adminApi = {
  dashboard: () => api.get<AdminDashboard>('/api/admin/dashboard'),

  listVendors: (q?: string, status?: string) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (status) p.set('status', status);
    const qs = p.toString();
    return api.get<{ vendors: AdminVendor[] }>(`/api/admin/vendors${qs ? `?${qs}` : ''}`);
  },
  getVendor: (id: string) => api.get<{ vendor: AdminVendor; users: AdminUser[] }>(`/api/admin/vendors/${id}`),
  createVendor: (body: Record<string, unknown>) => api.post<{ vendor: AdminVendor }>('/api/admin/vendors', body),
  updateVendor: (id: string, body: Record<string, unknown>) => api.patch<{ vendor: AdminVendor }>(`/api/admin/vendors/${id}`, body),

  createVendorUser: (vendorId: string, body: Record<string, unknown>) =>
    api.post<{ user: AdminUser; temporaryPassword: string }>(`/api/admin/vendors/${vendorId}/users`, body),
  updateUser: (id: string, body: Record<string, unknown>) => api.patch<{ user: AdminUser }>(`/api/admin/users/${id}`, body),
  resetUserPassword: (id: string) =>
    api.post<{ user: AdminUser; temporaryPassword: string }>(`/api/admin/users/${id}/reset-password`),

  listCategories: () => api.get<{ categories: AdminCategory[] }>('/api/admin/categories'),
  createCategory: (body: Record<string, unknown>) => api.post<{ category: AdminCategory }>('/api/admin/categories', body),
  updateCategory: (id: string, body: Record<string, unknown>) => api.patch<{ category: AdminCategory }>(`/api/admin/categories/${id}`, body),

  listMasterWorkbooks: () => api.get<{ workbooks: AdminMasterWorkbook[] }>('/api/admin/master-workbooks'),
};
