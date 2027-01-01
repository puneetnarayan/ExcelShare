import type { AdminCategory, AdminMasterWorkbook } from '../../shared/schemas/admin.js';
import type { ConnectionsReport } from '../../shared/schemas/reports.js';

/** What a package still needs, in order. */
export type SetupNext = 'upload' | 'publish' | 'assign' | 'complete';
export interface SetupMaster {
  id: string;
  code: string;
  name: string;
  published: boolean;
  /** Vendors it is assigned to. */
  vendors: number;
}
export interface SetupRow {
  id: string;
  code: string;
  name: string;
  masters: SetupMaster[];
  published: number;
  /** Different vendors over all master workbooks of the package. */
  vendors: number;
  next: SetupNext;
}

const ORDER: SetupNext[] = ['upload', 'publish', 'assign', 'complete'];

/** One row per active package, what is missing first. A package with several master workbooks is complete when every one is published and assigned. */
export function setupRows(categories: AdminCategory[], workbooks: AdminMasterWorkbook[], connections: ConnectionsReport): SetupRow[] {
  const active = connections.assignments.filter((a) => a.status === 'ACTIVE');
  return categories
    .filter((c) => c.status === 'ACTIVE')
    .map((c): SetupRow => {
      const own = workbooks.filter((w) => w.categoryId === c.id && w.status !== 'ARCHIVED');
      const masters = own.map((w) => ({ id: w.id, code: w.code, name: w.name, published: w.status === 'PUBLISHED', vendors: new Set(active.filter((a) => a.packageId === w.id).map((a) => a.vendorId)).size }));
      const ids = new Set(own.map((w) => w.id));
      const next: SetupNext = !masters.length ? 'upload' : masters.some((m) => !m.published) ? 'publish' : masters.some((m) => !m.vendors) ? 'assign' : 'complete';
      return { id: c.id, code: c.code, name: c.name, masters, published: masters.filter((m) => m.published).length, vendors: new Set(active.filter((a) => ids.has(a.packageId)).map((a) => a.vendorId)).size, next };
    })
    .sort((a, b) => ORDER.indexOf(a.next) - ORDER.indexOf(b.next) || a.code.localeCompare(b.code));
}
