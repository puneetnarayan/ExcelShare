/**
 * SAMPLE DATA - UI PREVIEW ONLY.
 * Nothing here is read from or written to the database. Every screen that imports this
 * module renders <SampleDataBanner />. Replace with API calls as endpoints are built.
 */
import type { VendorWorkbookStatus, WorkbookStatus } from '@shared/constants';

export interface SampleVendor {
  id: string;
  code: string;
  name: string;
  users: number;
  assigned: number;
  status: 'ACTIVE' | 'SUSPENDED';
}
export const SAMPLE_VENDORS: SampleVendor[] = [
  { id: 'sv-1', code: 'ABB', name: 'ABB', users: 3, assigned: 2, status: 'ACTIVE' },
  { id: 'sv-2', code: 'SIEMENS', name: 'Siemens', users: 2, assigned: 2, status: 'ACTIVE' },
  { id: 'sv-3', code: 'VENDOR3', name: 'Vendor 3', users: 1, assigned: 1, status: 'ACTIVE' },
  { id: 'sv-4', code: 'VENDOR4', name: 'Vendor 4', users: 0, assigned: 0, status: 'SUSPENDED' },
];

export interface SampleCategory {
  id: string;
  code: string;
  name: string;
  department: string;
  masterWorkbooks: number;
  status: 'ACTIVE' | 'ARCHIVED';
}
export const SAMPLE_CATEGORIES: SampleCategory[] = [
  { id: 'sc-1', code: 'PLC', name: 'PLC', department: 'BHQ', masterWorkbooks: 1, status: 'ACTIVE' },
  { id: 'sc-2', code: 'CCTV', name: 'CCTV', department: 'BHQ', masterWorkbooks: 1, status: 'ACTIVE' },
  { id: 'sc-3', code: 'TRANSFORMERS', name: 'Transformers', department: 'BHQ', masterWorkbooks: 1, status: 'ACTIVE' },
];

export interface SampleMasterWorkbook {
  id: string;
  code: string;
  category: string;
  version: number;
  status: WorkbookStatus;
  vendors: string[];
  submitted: number;
  updated: string;
}
export const SAMPLE_MASTER_WORKBOOKS: SampleMasterWorkbook[] = [
  { id: 'sm-1', code: 'BHQ_PLC_Master', category: 'PLC', version: 3, status: 'PUBLISHED', vendors: ['ABB', 'SIEMENS', 'VENDOR3'], submitted: 1, updated: '2 days ago' },
  { id: 'sm-2', code: 'BHQ_CCTV_Master', category: 'CCTV', version: 1, status: 'PUBLISHED', vendors: ['ABB', 'SIEMENS'], submitted: 0, updated: '1 week ago' },
  { id: 'sm-3', code: 'BHQ_TRANSFORMERS_Master', category: 'Transformers', version: 0, status: 'DRAFT', vendors: [], submitted: 0, updated: 'Today' },
];

export interface SampleVendorWorkbook {
  id: string;
  code: string;
  master: string;
  status: VendorWorkbookStatus;
  progress: number;
  due: string;
}
export const SAMPLE_VENDOR_WORKBOOKS: SampleVendorWorkbook[] = [
  { id: 'sw-1', code: 'BHQ_PLC_ABB', master: 'BHQ_PLC_Master', status: 'IN_PROGRESS', progress: 62, due: '15 Jan' },
  { id: 'sw-2', code: 'BHQ_CCTV_ABB', master: 'BHQ_CCTV_Master', status: 'NOT_STARTED', progress: 0, due: '31 Jan' },
];

export interface SampleActivity {
  id: string;
  text: string;
  when: string;
}
export const SAMPLE_ACTIVITY: SampleActivity[] = [
  { id: 'a1', text: 'SIEMENS submitted BHQ_PLC_SIEMENS', when: '1 hour ago' },
  { id: 'a2', text: 'ABB updated 14 responses in BHQ_PLC_ABB', when: '3 hours ago' },
  { id: 'a3', text: 'BHQ_PLC_Master published as version 3', when: '2 days ago' },
];

/** Grid preview for the workbook editor shell. Column owner mirrors master_columns.owner. */
export interface SampleGridColumn {
  id: string;
  header: string;
  owner: 'MASTER' | 'VENDOR';
  width: number;
}
export const SAMPLE_GRID_COLUMNS: SampleGridColumn[] = [
  { id: 'c1', header: 'Item', owner: 'MASTER', width: 200 },
  { id: 'c2', header: 'Specification', owner: 'MASTER', width: 280 },
  { id: 'c3', header: 'Qty', owner: 'MASTER', width: 70 },
  { id: 'c4', header: 'Make / Model offered', owner: 'VENDOR', width: 190 },
  { id: 'c5', header: 'Unit price', owner: 'VENDOR', width: 110 },
  { id: 'c6', header: 'Lead time (weeks)', owner: 'VENDOR', width: 130 },
  { id: 'c7', header: 'Remarks', owner: 'VENDOR', width: 200 },
];
export const SAMPLE_GRID_ROWS: string[][] = [
  ['CPU module', 'Redundant CPU, 4 MB memory', '2', 'Sample model A', '1,200', '8', ''],
  ['Digital input card', '32 channel, 24 V DC', '12', 'Sample model B', '340', '6', 'Alternate available'],
  ['Digital output card', '32 channel, relay', '8', '', '', '', ''],
  ['Analog input card', '16 channel, 4-20 mA', '10', 'Sample model C', '510', '6', ''],
  ['Power supply', '24 V DC, 20 A, redundant', '4', '', '', '', ''],
  ['Ethernet switch', 'Managed, 24 port', '3', '', '', '', ''],
];
