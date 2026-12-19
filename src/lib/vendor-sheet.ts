import type { VendorDirectoryRow, VendorImportRow, VendorImportResult } from '@shared/schemas/vendor-import';
import type { PackageImportRow } from '@shared/schemas/package-import';
import { downloadFile } from './export/download';

/*
 * Vendor directory as an Excel sheet (browser side, ExcelJS). One line per vendor user; a vendor without users is one line.
 * The importer reads the same layout. Passwords are never in the file (the server stores only hashes).
 */

const COLUMNS: { key: keyof VendorDirectoryRow; header: string; width: number }[] = [
  { key: 'department', header: 'Department', width: 16 },
  { key: 'code', header: 'Vendor code', width: 16 },
  { key: 'name', header: 'Vendor name', width: 30 },
  { key: 'legalName', header: 'Legal name', width: 30 },
  { key: 'contactEmail', header: 'Contact e-mail', width: 30 },
  { key: 'phone', header: 'Phone', width: 16 },
  { key: 'notes', header: 'Notes', width: 34 },
  { key: 'status', header: 'Status', width: 12 },
  { key: 'userName', header: 'User name', width: 26 },
  { key: 'userEmail', header: 'User e-mail', width: 32 },
  { key: 'userRole', header: 'User role', width: 16 },
  { key: 'userActive', header: 'User active', width: 12 },
];

const stamp = () => new Date().toISOString().slice(0, 10);
const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'vendors';

async function sheetBytes(sheetName: string, header: { header: string; width: number }[], lines: string[][]): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = header.map((h) => ({ header: h.header, width: h.width }));
  const head = ws.getRow(1);
  head.font = { bold: true, name: 'Calibri', size: 10 };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } };
  for (const l of lines) ws.addRow(l);
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: header.length } };
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

export async function downloadVendorDirectory(rows: VendorDirectoryRow[], label: string): Promise<void> {
  const bytes = await sheetBytes('Vendors', COLUMNS, rows.map((r) => COLUMNS.map((c) => r[c.key])));
  await downloadFile(bytes, `${safe(label)}_vendors_${stamp()}.xlsx`, 'xlsx');
}

/** The new logins created by an import, so the temporary passwords can be handed over (they are shown only once). */
export async function downloadNewLogins(logins: VendorImportResult['logins'], label: string): Promise<void> {
  const head = [
    { header: 'Vendor code', width: 16 },
    { header: 'User name', width: 26 },
    { header: 'User e-mail (sign-in)', width: 34 },
    { header: 'Temporary password', width: 30 },
  ];
  const bytes = await sheetBytes('New logins', head, logins.map((l) => [l.vendorCode, l.displayName, l.email, l.password]));
  await downloadFile(bytes, `${safe(label)}_new_logins_${stamp()}.xlsx`, 'xlsx');
}

/** Header words (lower-case, letters only) accepted for each field. */
const ALIASES: Record<Exclude<keyof VendorImportRow, 'row'>, string[]> = {
  code: ['vendorcode', 'code', 'suppliercode'],
  name: ['vendorname', 'name', 'vendor', 'company', 'companyname', 'supplier', 'suppliername'],
  legalName: ['legalname'],
  contactEmail: ['contactemail', 'contactemailaddress', 'companyemail', 'email', 'emailid', 'mail'],
  phone: ['phone', 'phonenumber', 'mobile', 'contactnumber', 'telephone'],
  notes: ['notes', 'remarks', 'note'],
  userName: ['username', 'contactname', 'contactperson', 'person', 'personname'],
  userEmail: ['useremail', 'useremailsignin', 'loginemail', 'signinemail'],
  userRole: ['userrole', 'role'],
};
const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');

function cellText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const o = v as { text?: unknown; richText?: { text: string }[]; result?: unknown; hyperlink?: string };
  if (Array.isArray(o.richText)) return o.richText.map((t) => t.text).join('').trim();
  if (o.text != null) return cellText(o.text).replace(/^mailto:/i, '');
  if (o.result != null) return cellText(o.result);
  if (o.hyperlink) return o.hyperlink.replace(/^mailto:/i, '');
  return '';
}

export interface ParsedVendorSheet {
  rows: VendorImportRow[];
  /** Header cells that were not recognised (ignored). */
  ignoredColumns: string[];
}

/** Reads the first worksheet that has a header row with a vendor code and a vendor name column. */
export async function parseVendorSheet(file: File): Promise<ParsedVendorSheet> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(await file.arrayBuffer());
  } catch {
    throw new Error('This file could not be read. Use an Excel .xlsx file, for example one you exported with “Export vendors”.');
  }
  for (const ws of wb.worksheets) {
    const head = ws.getRow(1);
    const col = new Map<string, number>();
    const ignored: string[] = [];
    head.eachCell({ includeEmpty: false }, (cell, n) => {
      const text = cellText(cell.value);
      const key = norm(text);
      const field = (Object.keys(ALIASES) as (keyof typeof ALIASES)[]).find((f) => ALIASES[f].includes(key));
      if (field && !col.has(field)) col.set(field, n);
      else if (text && key !== 'department' && key !== 'status' && key !== 'useractive') ignored.push(text);
    });
    if (!col.has('code') || !col.has('name')) continue;
    const rows: VendorImportRow[] = [];
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = (f: keyof typeof ALIASES) => (col.has(f) ? cellText(row.getCell(col.get(f)!).value) : '');
      const item: VendorImportRow = {
        row: r,
        code: get('code'),
        name: get('name'),
        legalName: get('legalName'),
        contactEmail: get('contactEmail'),
        phone: get('phone'),
        notes: get('notes'),
        userName: get('userName'),
        userEmail: get('userEmail'),
        userRole: get('userRole'),
      };
      if (Object.entries(item).some(([k, v]) => k !== 'row' && v !== '')) rows.push(item);
    }
    return { rows, ignoredColumns: ignored };
  }
  throw new Error('No sheet with the columns “Vendor code” and “Vendor name” was found in the first row. Export the vendors once to see the expected layout.');
}

/** Splits rows into requests that keep each vendor's lines together where possible. */
export function batchRows(rows: VendorImportRow[], size: number): VendorImportRow[][] {
  const batches: VendorImportRow[][] = [];
  let cur: VendorImportRow[] = [];
  for (let i = 0; i < rows.length; i++) {
    cur.push(rows[i]!);
    const last = cur.length >= size;
    const sameVendorNext = rows[i + 1] && rows[i + 1]!.code.trim().toUpperCase() === rows[i]!.code.trim().toUpperCase();
    if (last && (!sameVendorNext || cur.length >= size * 2 - 1)) {
      batches.push(cur);
      cur = [];
    }
  }
  if (cur.length) batches.push(cur);
  return batches;
}

// ---- packages ----------------------------------------------------------------------------------

export interface PackageExportRow {
  code: string;
  name: string;
  description: string;
  status: string;
  workbooks: number;
}

export async function downloadPackages(rows: PackageExportRow[], label: string): Promise<void> {
  const head = [
    { header: 'Package code', width: 18 },
    { header: 'Package name', width: 32 },
    { header: 'Description', width: 44 },
    { header: 'Status', width: 12 },
    { header: 'Master workbooks', width: 18 },
  ];
  const bytes = await sheetBytes('Packages', head, rows.map((r) => [r.code, r.name, r.description, r.status, String(r.workbooks)]));
  await downloadFile(bytes, `${safe(label)}_packages_${stamp()}.xlsx`, 'xlsx');
}

export async function parsePackageSheet(file: File): Promise<PackageImportRow[]> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(await file.arrayBuffer());
  } catch {
    throw new Error('This file could not be read. Use an Excel .xlsx file, for example one you exported with “Export packages”.');
  }
  const names: Record<'code' | 'name' | 'description', string[]> = {
    code: ['packagecode', 'code', 'categorycode'],
    name: ['packagename', 'name', 'package', 'category', 'categoryname'],
    description: ['description', 'details', 'notes'],
  };
  for (const ws of wb.worksheets) {
    const col = new Map<string, number>();
    ws.getRow(1).eachCell({ includeEmpty: false }, (cell, n) => {
      const key = norm(cellText(cell.value));
      const f = (Object.keys(names) as (keyof typeof names)[]).find((k) => names[k].includes(key));
      if (f && !col.has(f)) col.set(f, n);
    });
    if (!col.has('code') || !col.has('name')) continue;
    const rows: PackageImportRow[] = [];
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = (f: keyof typeof names) => (col.has(f) ? cellText(row.getCell(col.get(f)!).value) : '');
      const item = { row: r, code: get('code'), name: get('name'), description: get('description') };
      if (item.code || item.name || item.description) rows.push(item);
    }
    return rows;
  }
  throw new Error('No sheet with the columns “Package code” and “Package name” was found in the first row. Export the packages once to see the expected layout.');
}
