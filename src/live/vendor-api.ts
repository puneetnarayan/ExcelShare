import type { ExcelProtection } from '@shared/schemas/excel-password';
import type { SubmissionHistoryItem } from '@shared/schemas/review';
import type { SaveVendorResponsesInput, VendorSheetDocument } from '@shared/sheet-document';
import { api } from '@/lib/api';

export interface VendorWorkbookListItem {
  id: string;
  code: string;
  name: string;
  fileName: string;
  status: string;
  vendorId: string;
  packageCode: string;
  packageName: string;
  sheets: { id: string; name: string }[];
}
export interface VendorWorkbookDetail {
  id: string;
  code: string;
  name: string;
  fileName: string;
  status: string;
  packageCode: string;
  packageName: string;
  departmentName?: string;
  canEdit: boolean;
  /** The Admin froze this allotment: view only. */
  frozen?: boolean;
  /** Vendor view: salted hash that protects the Excel download (never the password). */
  excelProtection?: ExcelProtection | null;
  sheets: { id: string; name: string; position: number; extra?: boolean; pictures?: boolean }[];
  /** Set after an Admin decision: why changes were requested, or that it was approved. */
  review?: { status: string; comment: string | null; at: string | null; round: number } | null;
  /** Admin view only. */
  vendorName?: string;
  vendorCode?: string;
  masterWorkbookId?: string;
  masterWorkbookName?: string;
  submissions?: SubmissionHistoryItem[];
}
export interface MissingRequired {
  masterSheetId: string;
  sheetName: string;
  rowId: string;
  columnId: string;
  row: number;
  column: number;
}

/** Typed client for the vendor-side workbook endpoints. The server decides what each user may see and write. */
export const vendorApi = {
  list: () => api.get<{ workbooks: VendorWorkbookListItem[] }>('/api/vendor/workbooks'),
  get: (id: string) => api.get<{ workbook: VendorWorkbookDetail }>(`/api/vendor/workbooks/${id}`),
  document: (id: string, sheetId: string) => api.get<{ document: VendorSheetDocument }>(`/api/vendor/workbooks/${id}/sheets/${sheetId}/document`),
  saveResponses: (id: string, sheetId: string, body: SaveVendorResponsesInput, opts: { keepalive?: boolean } = {}) =>
    api.put<{ result: { versions: { rowId: string; columnId: string; version: number }[] } }>(`/api/vendor/workbooks/${id}/sheets/${sheetId}/responses`, body, opts),
  missingRequired: (id: string) => api.get<{ missingCount: number; missing: MissingRequired[] }>(`/api/vendor/workbooks/${id}/missing-required`),
  submit: (id: string) => api.post<Record<string, unknown>>(`/api/vendor/workbooks/${id}/submit`),
  emailMe: (id: string) => api.post<{ result: 'sent' | 'duplicate' | 'failed' | 'skipped'; to: string[]; cc: string[]; fileName: string; error?: string }>(`/api/vendor/workbooks/${id}/email-me`),
  emailCopy: (id: string) => api.post<{ result: 'sent' | 'duplicate' | 'failed' | 'skipped'; to: string[]; cc: string[]; fileName: string; error?: string }>(`/api/vendor/workbooks/${id}/email-copy`),
  // Activity tracking (Admin notifications / working time). Best effort: callers must ignore failures.
  recordLoad: (id: string, seconds: number, tint?: { view: 'admin' | 'vendor'; tints: 'on' | 'off' }) => api.post<{ recorded: boolean }>(`/api/vendor/workbooks/${id}/load-time`, { seconds, ...tint }),
  activityStart: (id: string, clientId: string) => api.post<{ tracked: boolean; heartbeatSeconds: number }>(`/api/vendor/workbooks/${id}/activity/start`, { clientId }),
  activityHeartbeat: (id: string, clientId: string, active: boolean) => api.post<{ tracked: boolean; heartbeatSeconds: number }>(`/api/vendor/workbooks/${id}/activity/heartbeat`, { clientId, active }),
  activityEnd: (id: string, clientId: string) => api.post<{ tracked: boolean }>(`/api/vendor/workbooks/${id}/activity/end`, { clientId }, { keepalive: true }),
};

/** The Admin's own endpoints for a vendor's workbook: same shapes as the vendor ones, no restrictions on what can be edited. */
export const adminVendorApi = {
  get: (id: string) => api.get<{ workbook: VendorWorkbookDetail }>(`/api/admin/vendor-workbooks/${id}`),
  document: (id: string, sheetId: string) => api.get<{ document: VendorSheetDocument }>(`/api/admin/vendor-workbooks/${id}/sheets/${sheetId}/document`),
  saveResponses: (id: string, sheetId: string, body: SaveVendorResponsesInput, opts: { keepalive?: boolean } = {}) =>
    api.put<{ result: { versions: { rowId: string; columnId: string; version: number }[] } }>(`/api/admin/vendor-workbooks/${id}/sheets/${sheetId}/responses`, body, opts),
  /** What the vendor sees (locked cells, hidden columns): used to build the Excel file the Admin e-mails to a vendor. */
  vendorView: (id: string, sheetId: string) => api.get<{ document: VendorSheetDocument }>(`/api/admin/vendor-workbooks/${id}/sheets/${sheetId}/vendor-view`),
  /** Admin only: leaves columns / rows out of this vendor's workbook (the master and the other vendors keep them). */
  removeStructure: (id: string, sheetId: string, body: { columnIds: string[]; rowIds: string[] }) => api.post<{ result: { removedColumns: number; removedRows: number } }>(`/api/admin/vendor-workbooks/${id}/sheets/${sheetId}/remove`, body),
  /** The same for adding: empty rows / columns directly after `afterId`. */
  addStructure: (id: string, sheetId: string, body: { kind: 'row' | 'column'; afterId: string | null; count: number }) => api.post<{ result: { ids: string[] } }>(`/api/admin/vendor-workbooks/${id}/sheets/${sheetId}/add`, body),
  renameSheet: (id: string, sheetId: string, name: string) => api.patch<{ result: { name: string } }>(`/api/admin/vendor-workbooks/${id}/sheets/${sheetId}`, { name }),
  removeSheet: (id: string, sheetId: string) => api.delete<{ result: { removed: boolean } }>(`/api/admin/vendor-workbooks/${id}/sheets/${sheetId}`, undefined),
  review: (id: string, body: { action: 'approve' | 'reopen'; comment?: string }) => api.post<{ status: string; round: number | null }>(`/api/admin/vendor-workbooks/${id}/review`, body),
};
