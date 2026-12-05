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
  canEdit: boolean;
  sheets: { id: string; name: string; position: number }[];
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
};
