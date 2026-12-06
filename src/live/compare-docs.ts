import type { CompareValue, Comparison } from '@shared/schemas/comparison';
import type { DocColumn, DocRow } from '@shared/sheet-document';
import type { LoadedDocument } from './sheet/adapter';

/** Last-cell wording that counts as closed. */
const CLOSED = new Set(['point closed', 'noted', 'noted for compliance']);
export const isClosedText = (v: CompareValue) => typeof v === 'string' && CLOSED.has(v.trim().toLowerCase());
/** Pastel header colour per vendor (cycles). */
export const VENDOR_TINTS = ['#dbeafe', '#fce7f3', '#dcfce7', '#fef3c7', '#ede9fe', '#cffafe', '#ffe4e6', '#e0e7ff'];
export const FROZEN_BG = '#fffbe0';
export const GREEN_BG = '#dcfce7';
export const RED_BG = '#fdeeee';

const text = (v: CompareValue) => (v === null ? '' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'number' ? v.toLocaleString() : v);

/**
 * One read-only worksheet document per compared worksheet: row 1 = frozen headers + vendor names (merged over each vendor's
 * block), then the master's frozen identifier columns and each vendor's last `count` filled cells. The vendor's last cell is
 * green when closed ("Point closed" / "Noted" / "Noted for compliance"), otherwise light red. Rows where every vendor with
 * content is closed are left out when `showClosed` is false.
 */
export function buildCompareDocs(c: Comparison, count: number, showClosed: boolean): LoadedDocument[] {
  const n = Math.max(1, Math.min(5, count));
  return c.grid.map((g) => {
    const F = g.frozenHeaders.length;
    const total = F + c.vendors.length * n;
    const col = (i: number, header: string, width: number): DocColumn => ({ id: `${g.sheetId}:c${i}`, header, dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, width, choices: [], defaultValue: null, currency: null, validation: null });
    const columns: DocColumn[] = Array.from({ length: total }, (_, i) => col(i, i < F ? g.frozenHeaders[i]! : (c.vendors[Math.floor((i - F) / n)]?.vendorName ?? ''), i < F ? 170 : 130));

    const styles: LoadedDocument['styles'] = {
      f: { bg: { rgb: FROZEN_BG } },
      hf: { bg: { rgb: FROZEN_BG }, bl: 1 },
      green: { bg: { rgb: GREEN_BG } },
      red: { bg: { rgb: RED_BG } },
    } as never;
    c.vendors.forEach((_, vi) => {
      (styles as Record<string, unknown>)[`hv${vi}`] = { bg: { rgb: VENDOR_TINTS[vi % VENDOR_TINTS.length] }, bl: 1, ht: 2 };
    });

    const cells: LoadedDocument['cells'] = [];
    g.frozenHeaders.forEach((h, i) => cells.push({ r: 0, c: i, v: h, s: 'hf' }));
    c.vendors.forEach((v, vi) => {
      for (let k = 0; k < n; k++) cells.push({ r: 0, c: F + vi * n + k, v: k === 0 ? v.vendorName : null, s: `hv${vi}` });
    });

    const rowsOut = g.rows.filter((r) => {
      if (showClosed) return true;
      const withContent = r.vendors.filter((x) => x.length > 0);
      return !(withContent.length > 0 && withContent.every((x) => isClosedText(x[x.length - 1]!.v)));
    });
    rowsOut.forEach((r, ri) => {
      const row = ri + 1;
      r.frozen.forEach((v, i) => cells.push({ r: row, c: i, v: v === null ? null : text(v), s: 'f' }));
      r.vendors.forEach((all, vi) => {
        const shown = all.slice(-n);
        shown.forEach((cell, j) => {
          const k = n - shown.length + j; // right-aligned: the last cell is the last column of the block
          cells.push({ r: row, c: F + vi * n + k, v: text(cell.v), ...(k === n - 1 ? { s: isClosedText(cell.v) ? 'green' : 'red' } : {}) });
        });
      });
    });

    const rows: DocRow[] = Array.from({ length: rowsOut.length + 1 }, (_, i) => ({ id: `${g.sheetId}:r${i}`, height: null, vendorEditable: false, isRequired: false, allowVendorDelete: false, isLocked: true }));
    const merges = n > 1 ? c.vendors.map((_, vi) => ({ r1: 0, r2: 0, c1: F + vi * n, c2: F + vi * n + n - 1 })) : [];
    return { sheetId: g.sheetId, name: g.sheetName, revision: 0, columns, rows, cells, styles, config: { merges, freezeRows: 1, freezeColumns: F }, plainFreeze: true };
  });
}
