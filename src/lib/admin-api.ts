import type { DeliverSharedSheetsResult } from '@shared/schemas/master-workbook';
import type { CopiedComments, DropSheetsInput } from '@shared/schemas/shared-sheets';
import type { AppSettings } from '@shared/schemas/settings';
import type { MoveSheetImageInput, UploadSheetImageInput } from '@shared/sheet-images';
import type { DailyUsageReport } from '@shared/usage-periods';
import type { ConnectionsReport, FlowReport, NeonCapacity, NetworkEventsReport, IdleReport, StorageReport, TransferReport, UsageReport } from '@shared/schemas/reports';
import type { Comparison, ComparisonOverviewRow } from '@shared/schemas/comparison';
import type { AssignableUser, AssignmentOverview, AssignVendorsResult, VendorWorkbookRow } from '@shared/schemas/assignment';
import type {
  AdminCategory,
  AdminDashboard,
  AdminMasterWorkbook,
  AdminUser,
  AdminVendor,
} from '@shared/schemas/admin';
import type { MasterCell, MasterColumn, MasterSheetSummary, SheetGrid } from '@shared/schemas/master-workbook';
import type { SaveSheetDocumentInput, SheetDocument } from '@shared/sheet-document';
import type { SearchResponse } from '@shared/search-query';
import type { DeleteDepartmentInput, DeleteDepartmentResult, MoveOrphansInput, MoveOrphansResult, Orphans } from '@shared/schemas/department-delete';
import type { CreateDepartmentAdminInput, CreateDepartmentInput, DepartmentAdminRow, DepartmentRow, UpdateDepartmentAdminInput, UpdateDepartmentInput } from '@shared/schemas/department';
import type { VendorDirectoryRow, VendorImportResult, VendorImportRow } from '@shared/schemas/vendor-import';
import type { PackageImportResult, PackageImportRow } from '@shared/schemas/package-import';
import { api } from '@/lib/api';

export interface ActivityItem {
  vendorWorkbookId: string;
  code: string;
  name: string;
  vendorId: string;
  vendorName: string;
  vendorCode: string;
  masterWorkbookId: string;
  masterWorkbookName: string;
  status: string;
  openNow: boolean;
  lastOpenedAt: string | null;
  lastClosedAt: string | null;
  totalActiveSeconds: number;
  visitCount: number;
  lastSubmittedAt: string | null;
  submissionRound: number | null;
  reminder: { enabled: boolean; days: number } | null;
}
export interface ActivityHistory {
  workbook: { id: string; code: string; name: string; vendorName: string };
  visits: { id: string; openedAt: string; closedAt: string | null; closeReason: string | null; lastSeenAt: string; activeSeconds: number; open: boolean }[];
  submissions: { round: number; status: string; at: string; by: string }[];
  notifications: { id: string; type: string; status: string; subject: string; attempts: number; lastError: string | null; createdAt: string; sentAt: string | null }[];
}

export interface WorkbookDetail {
  workbook: AdminMasterWorkbook;
  sheets: MasterSheetSummary[];
}

/** Typed client for the Admin-only endpoints. The server enforces every permission. */
export const adminApi = {
  listDepartments: () => api.get<{ departments: DepartmentRow[] }>('/api/admin/departments'),
  createDepartment: (body: CreateDepartmentInput) => api.post<{ department: DepartmentRow; admin?: { user: DepartmentAdminRow; temporaryPassword: string } }>('/api/admin/departments', body),
  updateDepartment: (id: string, body: UpdateDepartmentInput) => api.patch<{ department: DepartmentRow }>(`/api/admin/departments/${id}`, body),
  deleteDepartment: (id: string, body: DeleteDepartmentInput) => api.post<DeleteDepartmentResult>(`/api/admin/departments/${id}/delete`, body),
  purgeDepartment: (id: string, confirm: string) => api.delete<{ done: boolean; left: number; code: string; name: string }>(`/api/admin/departments/${id}`, { confirm }),
  listOrphans: () => api.get<Orphans>('/api/admin/departments/orphans'),
  moveOrphans: (body: MoveOrphansInput) => api.post<MoveOrphansResult>('/api/admin/departments/orphans', body),
  listDepartmentAdmins: (id: string) => api.get<{ admins: DepartmentAdminRow[] }>(`/api/admin/departments/${id}/admins`),
  createDepartmentAdmin: (id: string, body: CreateDepartmentAdminInput) => api.post<{ user: DepartmentAdminRow; temporaryPassword: string }>(`/api/admin/departments/${id}/admins`, body),
  updateDepartmentAdmin: (id: string, body: UpdateDepartmentAdminInput) => api.patch<{ admin: DepartmentAdminRow }>(`/api/admin/department-admins/${id}`, body),
  resetDepartmentAdminPassword: (id: string) => api.post<{ user: DepartmentAdminRow; temporaryPassword: string }>(`/api/admin/department-admins/${id}/reset-password`),

  search: (q: string, full = false) => api.get<SearchResponse>(`/api/admin/search?q=${encodeURIComponent(q)}${full ? '&full=1' : ''}`),
  activity: (vendorId?: string) => api.get<{ items: ActivityItem[] }>(`/api/admin/activity${vendorId ? `?vendorId=${vendorId}` : ''}`),
  activityHistory: (id: string) => api.get<ActivityHistory>(`/api/admin/vendor-workbooks/${id}/activity`),
  setReminder: (id: string, body: { enabled: boolean; days: number }) => api.put<{ reminder: { enabled: boolean; days: number } }>(`/api/admin/vendor-workbooks/${id}/reminder`, body),
  sendTestEmail: () => api.post<{ result: 'sent' | 'duplicate' | 'failed' | 'skipped'; error: string | null }>('/api/admin/notifications/test'),
  recordLoad: (kind: 'master' | 'vendor' | 'compare', id: string, seconds: number, tint?: { view: 'admin' | 'vendor'; tints: 'on' | 'off' }) => api.post<{ recorded: boolean }>('/api/admin/workbook-loads', { kind, id, seconds, ...tint }),
  logs: (scope: 'vendor' | 'all', onlyLoads = false) => api.get<{ scope: string; limit: number; retained: number; entries: { id: string; action: string; entityType: string; actor: string | null; actorRole: string | null; loginId: string | null; vendor: string | null; fileName: string | null; loadSeconds: number | null; loadView: 'admin' | 'vendor' | null; loadTints: 'on' | 'off' | null; createdAt: string }[] }>(`/api/admin/logs?scope=${scope}${onlyLoads ? '&loads=1' : ''}`),
  dashboard: () => api.get<AdminDashboard>('/api/admin/dashboard'),

  listVendors: (q?: string, status?: string) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (status) p.set('status', status);
    const qs = p.toString();
    return api.get<{ vendors: AdminVendor[] }>(`/api/admin/vendors${qs ? `?${qs}` : ''}`);
  },
  getVendor: (id: string) => api.get<{ vendor: AdminVendor; users: AdminUser[]; workbooks: VendorWorkbookRow[] }>(`/api/admin/vendors/${id}`),
  vendorDirectory: () => api.get<{ rows: VendorDirectoryRow[] }>('/api/admin/vendor-directory'),
  importVendors: (body: { dryRun: boolean; rows: VendorImportRow[] }) => api.post<VendorImportResult>('/api/admin/vendor-directory/import', body),
  importPackages: (body: { dryRun: boolean; rows: PackageImportRow[] }) => api.post<PackageImportResult>('/api/admin/package-directory/import', body),
  createVendor: (body: Record<string, unknown>) => api.post<{ vendor: AdminVendor; login?: { email: string; password: string } }>('/api/admin/vendors', body),
  updateVendor: (id: string, body: Record<string, unknown>) => api.patch<{ vendor: AdminVendor }>(`/api/admin/vendors/${id}`, body),

  createVendorUser: (vendorId: string, body: Record<string, unknown>) =>
    api.post<{ user: AdminUser; temporaryPassword: string }>(`/api/admin/vendors/${vendorId}/users`, body),
  updateUser: (id: string, body: Record<string, unknown>) => api.patch<{ user: AdminUser }>(`/api/admin/users/${id}`, body),
  resetUserPassword: (id: string) =>
    api.post<{ user: AdminUser; temporaryPassword: string }>(`/api/admin/users/${id}/reset-password`),

  archivedUsers: () => api.get<{ users: { id: string; email: string; displayName: string; vendorId: string | null; vendorCode: string | null; vendorName: string | null }[] }>('/api/admin/archived-users'),
  purgeUser: (id: string, confirm: string) => api.delete<{ deleted: true; code: string; name: string }>(`/api/admin/users/${id}`, { confirm }),
  purgeVendor: (id: string, confirm: string) => api.delete<{ deleted: true; code: string; name: string }>(`/api/admin/vendors/${id}`, { confirm }),
  purgeCategory: (id: string, confirm: string) => api.delete<{ deleted: true; code: string; name: string }>(`/api/admin/categories/${id}`, { confirm }),
  purgeWorkbook: (id: string, confirm: string) => api.delete<{ deleted: true; code: string; name: string }>(`/api/admin/master-workbooks/${id}`, { confirm }),

  listCategories: () => api.get<{ categories: AdminCategory[] }>('/api/admin/categories'),
  createCategory: (body: Record<string, unknown>) => api.post<{ category: AdminCategory }>('/api/admin/categories', body),
  updateCategory: (id: string, body: Record<string, unknown>) => api.patch<{ category: AdminCategory }>(`/api/admin/categories/${id}`, body),

  // ---- master workbooks (Phase 4)
  listMasterWorkbooks: (filter: { q?: string; status?: string; categoryId?: string } = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) if (v) p.set(k, v);
    const qs = p.toString();
    return api.get<{ workbooks: AdminMasterWorkbook[] }>(`/api/admin/master-workbooks${qs ? `?${qs}` : ''}`);
  },
  createWorkbook: (body: Record<string, unknown>) => api.post<WorkbookDetail>('/api/admin/master-workbooks', body),
  getWorkbook: (id: string) => api.get<WorkbookDetail>(`/api/admin/master-workbooks/${id}`),
  updateWorkbook: (id: string, body: Record<string, unknown>) => api.patch<WorkbookDetail>(`/api/admin/master-workbooks/${id}`, body),

  comparisonOverview: (categoryId?: string, vendorId?: string) => {
    const q = new URLSearchParams();
    if (categoryId) q.set('categoryId', categoryId);
    if (vendorId) q.set('vendorId', vendorId);
    return api.get<{ workbooks: ComparisonOverviewRow[] }>(`/api/admin/comparison${q.size ? `?${q}` : ''}`);
  },
  addReviewColumn: (masterId: string, header?: string, kind: 'admin' | 'vendor' = 'admin', mode: 'new' | 'copy' = 'new', vendorIds?: string[]) => api.post<{ added: number }>(`/api/admin/master-workbooks/${masterId}/review-column`, { ...(header ? { header } : {}), kind, mode, ...(vendorIds?.length ? { vendorIds } : {}) }),
  reviewColumnState: (masterId: string) => api.get<{ admin: boolean; vendor: boolean; undo: 'admin' | 'vendor' | null; columns: { ordinal: number; kind: 'admin' | 'vendor'; header: string; forVendors: string[] | null; forVendorNames: string[] }[] }>(`/api/admin/master-workbooks/${masterId}/review-column`),
  removeReviewColumn: (masterId: string, ordinal: number) => api.post<{ removed: number }>(`/api/admin/master-workbooks/${masterId}/review-column`, { remove: ordinal }),
  undoReviewColumn: (masterId: string) => api.delete<{ removed: number; kind: 'admin' | 'vendor' | null }>(`/api/admin/master-workbooks/${masterId}/review-column`, {}),
  compare: (masterId: string, vendorIds?: string[], sheetId?: string) => {
    const q = new URLSearchParams();
    if (vendorIds?.length) q.set('vendorIds', vendorIds.join(','));
    if (sheetId) q.set('sheetId', sheetId);
    return api.get<{ comparison: Comparison }>(`/api/admin/comparison/${masterId}${q.size ? `?${q}` : ''}`);
  },
  getAssignments: (workbookId: string) => api.get<AssignmentOverview>(`/api/admin/master-workbooks/${workbookId}/assignments`),
  setAssignmentCc: (assignmentId: string, ccEmails: string[]) => api.put<{ ccEmails: string[] }>(`/api/admin/assignments/${assignmentId}/cc`, { ccEmails }),
  idleReport: () => api.get<IdleReport>('/api/admin/reports/idle'),
  flowReport: () => api.get<FlowReport>('/api/admin/reports/flow'),
  connectionsReport: () => api.get<ConnectionsReport>('/api/admin/reports/connections'),
  settings: () => api.get<{ settings: AppSettings; emailConfigured: boolean }>('/api/admin/settings'),
  setUserPassword: (id: string, body: { password?: string; sendEmail?: boolean }) => api.post<{ user: AdminUser; password: string; email: { result: 'sent' | 'skipped' | 'failed'; note?: string } | null }>(`/api/admin/users/${id}/password`, body),
  setDepartmentAdminPassword: (id: string, body: { password?: string; sendEmail?: boolean }) => api.post<{ user: DepartmentAdminRow; password: string; email: { result: 'sent' | 'skipped' | 'failed'; note?: string } | null }>(`/api/admin/department-admins/${id}/password`, body),
  saveSettings: (v: AppSettings) => api.put<{ settings: AppSettings }>('/api/admin/settings', v),
  usageReport: (days: number | 'all') => api.get<UsageReport>(`/api/admin/reports/network-usage?days=${days}`),
  dailyUsage: () => api.get<DailyUsageReport>('/api/admin/reports/network-events?daily=1'),
  networkEvents: (days: number | 'all') => api.get<NetworkEventsReport>(`/api/admin/reports/network-events?days=${days}`),
  transferReport: () => api.get<TransferReport>('/api/admin/reports/transfer'),
  downloadBackup: () => api.download('/api/admin/backup'),
  neonAllowance: () => api.get<{ neon: NeonCapacity }>('/api/admin/reports/neon-allowance'),
  storageReport: () => api.get<StorageReport>('/api/admin/reports/storage'),
  assignVendors: (workbookId: string, vendorIds: string[], changeColour?: string, userIds?: string[]) => api.post<AssignVendorsResult>(`/api/admin/master-workbooks/${workbookId}/assignments`, { vendorIds, ...(userIds ? { userIds } : {}), ...(changeColour ? { changeColour } : {}) }),
  getExcelPassword: (vendorWorkbookId: string) => api.get<{ password: string | null }>(`/api/admin/vendor-workbooks/${vendorWorkbookId}/excel-password`),
  setExcelPassword: (vendorWorkbookId: string, password: string | null) => api.put<{ password: string | null }>(`/api/admin/vendor-workbooks/${vendorWorkbookId}/excel-password`, { password }),
  emailExcel: (vendorWorkbookId: string, body: { to: string[]; fileName: string; content: string }) => api.post<{ result: 'sent' | 'duplicate' | 'failed' | 'skipped'; to: string[]; fileName: string; error?: string }>(`/api/admin/vendor-workbooks/${vendorWorkbookId}/email-excel`, body),
  setAssignmentFrozen: (assignmentId: string, frozen: boolean) => api.put<{ frozen: boolean }>(`/api/admin/assignments/${assignmentId}/freeze`, { frozen }),
  revokeAssignment: (assignmentId: string) => api.delete<{ status: 'REVOKED' }>(`/api/admin/assignments/${assignmentId}`, {}),
  setAssignmentUsers: (assignmentId: string, userIds: string[]) => api.put<{ users: AssignableUser[]; assignmentStatus: 'ACTIVE' | 'REVOKED' }>(`/api/admin/assignments/${assignmentId}/users`, { userIds }),
  createSheet: (workbookId: string, name: string) => api.post<WorkbookDetail & { sheetId: string }>(`/api/admin/master-workbooks/${workbookId}/sheets`, { name }),
  updateSheet: (sheetId: string, body: Record<string, unknown>) => api.patch<WorkbookDetail>(`/api/admin/sheets/${sheetId}`, body),
  reorderSheets: (workbookId: string, ids: string[]) => api.post<WorkbookDetail>(`/api/admin/master-workbooks/${workbookId}/sheets/reorder`, { ids }),
  getSheet: (sheetId: string, includeArchived = false) => api.get<SheetGrid>(`/api/admin/sheets/${sheetId}${includeArchived ? '?includeArchived=true' : ''}`),

  // ---- spreadsheet engine (Phase 4B): whole-sheet documents
  getSheetDocument: (sheetId: string) => api.get<{ document: SheetDocument }>(`/api/admin/sheets/${sheetId}/document`),
  saveSheetDocument: (sheetId: string, body: SaveSheetDocumentInput, opts: { importing?: boolean; keepalive?: boolean | undefined } = {}) =>
    api.put<{ result: { revision: number } }>(`/api/admin/sheets/${sheetId}/document${opts.importing ? '?import=1' : ''}`, body, opts.keepalive ? { keepalive: true } : {}),

  /** Adds an empty extra worksheet at the end of ONE vendor's workbook (Flow). The name gets a number when it is already taken. */
  createExtraSheet: (vendorWorkbookId: string, name: string) => api.post<{ sheetId: string; name: string }>(`/api/admin/vendor-workbooks/${vendorWorkbookId}/extra-sheets`, { name }),

  /** Flow, a file dropped on a package: an empty master worksheet with a free name; then, once filled, the worksheets for every vendor (with the comments of rows that did not change), and the reopening after a replaced one. */
  createSharedSheet: (masterId: string, name: string) => api.post<{ sheetId: string; name: string }>(`/api/admin/master-workbooks/${masterId}/shared-sheets`, { name }),
  deliverSharedSheets: (masterId: string, body: DropSheetsInput) => api.put<DeliverSharedSheetsResult & { copies: CopiedComments[] }>(`/api/admin/master-workbooks/${masterId}/shared-sheets`, body),

  /** Places one (already shrunk) picture in a master worksheet. */
  addSheetImage: (sheetId: string, body: UploadSheetImageInput) => api.post<{ placementId: string; imageId: string }>(`/api/admin/sheets/${sheetId}/images`, body),

  moveSheetImage: (sheetId: string, placementId: string, body: MoveSheetImageInput) => api.patch<{ placementId: string }>(`/api/admin/sheets/${sheetId}/images/${placementId}`, body),
  deleteSheetImage: (sheetId: string, placementId: string) => api.delete<{ placementId: string }>(`/api/admin/sheets/${sheetId}/images/${placementId}`, undefined),

  createColumn: (sheetId: string, body: Record<string, unknown>) => api.post<{ column: MasterColumn }>(`/api/admin/sheets/${sheetId}/columns`, body),
  updateColumn: (columnId: string, body: Record<string, unknown>) => api.patch<{ column: MasterColumn }>(`/api/admin/columns/${columnId}`, body),
  reorderColumns: (sheetId: string, ids: string[]) => api.post<SheetGrid>(`/api/admin/sheets/${sheetId}/columns/reorder`, { ids }),

  createRows: (sheetId: string, count = 1) => api.post<{ rowIds: string[]; grid: SheetGrid }>(`/api/admin/sheets/${sheetId}/rows`, { count }),
  updateRow: (rowId: string, archived: boolean) => api.patch<SheetGrid>(`/api/admin/rows/${rowId}`, { archived }),
  reorderRows: (sheetId: string, ids: string[]) => api.post<SheetGrid>(`/api/admin/sheets/${sheetId}/rows/reorder`, { ids }),

  setCell: (rowId: string, columnId: string, value: MasterCell['value'], expectedVersion: number) =>
    api.put<{ cell: { value: MasterCell['value']; version: number; changed: boolean } }>(`/api/admin/rows/${rowId}/cells/${columnId}`, { value, expectedVersion }),
};
