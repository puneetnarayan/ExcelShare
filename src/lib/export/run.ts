import { paintReviewColumns } from '@/live/compare-docs';
import { normaliseDocument, type LoadedDocument } from '@/live/sheet/adapter';
import { parseCenterTexts } from '../../../shared/schemas/settings.js';
import { ensureSettings } from '@/lib/app-settings';
import { formatDateTime } from '../../../shared/format-datetime.js';
import { vendorize } from '../../../shared/vendor-name.js';
import type { Comparison } from '../../../shared/schemas/comparison.js';
import { adminApi } from '../admin-api';
import { api } from '../api';
import { adminVendorApi, vendorApi } from '../../live/vendor-api';
import type { ComparisonExportOptions } from './comparison-model.js';
import { downloadFile } from './download';
import { exportFileName, safePart, type ExportFormat } from './names.js';
import type { ExportOptions, ExportSheet, WorkbookExport } from './types.js';

/* Orchestration: fetch the saved data the Admin may already read, build the file in the browser, download it, audit it. */

const stamp = () => formatDateTime(new Date());

async function finish(bytes: ArrayBuffer, parts: string[], format: ExportFormat, kind: 'master_workbook' | 'vendor_workbook' | 'comparison', id: string, audit = true, deliver?: (bytes: ArrayBuffer, fileName: string) => Promise<void>): Promise<string> {
  const fileName = exportFileName(parts, format);
  if (deliver) {
    // E-mail instead of download: the caller sends the very same bytes (nothing is downloaded or written to the export log).
    await deliver(bytes, fileName);
    return fileName;
  }
  if (!(await downloadFile(bytes, fileName, format))) return fileName; // the person cancelled the save dialog: nothing was saved, nothing is logged
  // The audit entry must never block the download the Admin already has.
  if (audit) void api.post('/api/admin/exports', { kind, id, format, fileName }).catch(() => undefined);
  return fileName;
}

async function build(format: ExportFormat, data: WorkbookExport, options: ExportOptions): Promise<ArrayBuffer> {
  if (format === 'xlsx') return (await import('./xlsx.js')).buildWorkbookXlsx(data, { ...options, index: true });
  return (await import('./pdf.js')).buildWorkbookPdf(data);
}

export async function exportMasterWorkbook(id: string, format: ExportFormat, options: ExportOptions): Promise<string> {
  const { workbook, sheets } = await adminApi.getWorkbook(id);
  const active = sheets.filter((s) => !s.archived).sort((a, b) => a.position - b.position);
  const docs = await Promise.all(active.map((s) => adminApi.getSheetDocument(s.id)));
  // The file looks like the sheet on screen: "Point closed" green and centred, the Config centred texts, Calibri 9 (whatever the Show tints settings say).
  const centerWords = parseCenterTexts((await ensureSettings()).centerTexts);
  const exportSheets: ExportSheet[] = docs.map((d) => normaliseDocument(d.document as unknown as LoadedDocument, centerWords) as unknown as ExportSheet);
  const data: WorkbookExport = {
    info: {
      title: `${workbook.name} (master workbook)`,
      facts: [
        ['Workbook', `${workbook.name} (${workbook.code})`],
        ['Category', `${workbook.categoryName} (${workbook.categoryCode})`],
        ['Status', workbook.status],
        ['Version', workbook.currentVersion === 0 ? 'unpublished' : `v${workbook.currentVersion}`],
        ['Worksheets', String(exportSheets.length)],
        ['Content', 'Saved version of the master (answers of vendors are not included)'],
        ['Exported', stamp()],
      ],
    },
    sheets: exportSheets,
  };
  return finish(await build(format, data, options), [...(workbook.departmentName ? [workbook.departmentName] : []), workbook.code, 'master'], format, 'master_workbook', id);
}

/** The vendor's own download (`as` = 'vendor') reads through the vendor API and is not written to the Admin export log. */
export async function exportVendorWorkbook(id: string, format: ExportFormat, options: ExportOptions, as: 'admin' | 'vendor' | 'send' = 'admin', deliver?: (bytes: ArrayBuffer, fileName: string) => Promise<void>): Promise<string> {
  // 'send': the Admin builds exactly the file the vendor would download (the vendor's view, locked, with the password) to e-mail it.
  const read = as === 'vendor' ? vendorApi : as === 'send' ? { get: adminVendorApi.get, document: adminVendorApi.vendorView } : adminVendorApi;
  const { workbook } = await read.get(id);
  const docs = await Promise.all(workbook.sheets.map((s) => read.document(id, s.id)));
  const last = workbook.submissions?.[0];
  const settings = await ensureSettings();
  const data: WorkbookExport = {
    info: {
      title: `${workbook.fileName.replace(/\.xlsx$/i, '')} (vendor workbook)`,
      facts: [
        ['Vendor', `${workbook.vendorName} (${workbook.vendorCode})`],
        ['Workbook', `${workbook.code}`],
        ['Master workbook', workbook.masterWorkbookName ?? ''],
        ['Category', `${workbook.packageName} (${workbook.packageCode})`],
        ['Status', workbook.status],
        ...(last ? ([['Latest submission', `Round ${last.round}: ${last.status.toLowerCase()}`]] as [string, string][]) : []),
        ['Content', "Master content with this vendor's saved answers laid over it"],
        ['Exported', stamp()],
      ],
    },
    // The added Admin / vendor columns are painted exactly as on screen (Config colours, table lines), so the file looks the same.
    sheets: docs.map((d) => {
      const x = d.document;
      const base = normaliseDocument({ sheetId: x.masterSheetId, name: x.name, revision: 0, columns: x.columns, rows: x.rows, cells: x.cells, styles: x.styles as never, config: x.config, ...(x.images?.length ? { images: x.images } : {}) } as never, parseCenterTexts(settings.centerTexts));
      const painted = paintReviewColumns(base, { vendor: settings.vendorColour, admin: settings.adminColour }, parseCenterTexts(settings.centerTexts));
      // Wherever the heading rows say "vendor" the file says this vendor's own name instead.
      const head = Math.max(1, painted.config.freezeRows || 0);
      const cells = painted.cells.map((c) => (c.r < head && typeof c.v === 'string' ? { ...c, v: vendorize(c.v, workbook.vendorName ?? '') } : c));
      return { ...(painted as object), cells, sheetId: x.masterSheetId, ...(x.extra ? { extra: true } : {}) } as never;
    }),
  };
  // The vendor's own Excel file keeps the app's locks: only the cells the vendor may edit stay unlocked (nothing when frozen / submitted).
  // Only the files made for a vendor carry the very hidden identification sheet (the Admin's own download has none).
  let withLocks: ExportOptions = as === 'admin' ? { ...options } : { ...options, embedIds: { vendorWorkbookId: id } };
  if (as === 'vendor') withLocks = { ...withLocks, protect: { canEdit: workbook.canEdit, ...(workbook.excelProtection ? { hash: workbook.excelProtection } : {}) } };
  if (as === 'send') {
    const { password } = await adminApi.getExcelPassword(id);
    // Like the vendor's own download: once the workbook is submitted or approved nothing in it can be edited.
    withLocks = { ...withLocks, protect: { canEdit: !['SUBMITTED', 'ACCEPTED'].includes(workbook.status), ...(password ? { password } : {}) } };
  }
  return finish(await build(format, data, withLocks), [workbook.departmentName ?? '', workbook.packageName ?? '', workbook.vendorName ?? ''], format, 'vendor_workbook', id, as !== 'vendor', deliver);
}

export async function exportComparison(cmp: Comparison, format: ExportFormat, options: ComparisonExportOptions, exportedBy?: string): Promise<string> {
  const bytes = format === 'xlsx' ? await (await import('./xlsx.js')).buildComparisonXlsx(cmp, options, exportedBy) : await (await import('./pdf.js')).buildComparisonPdf(cmp, options, exportedBy);
  return finish(bytes, [safePart(cmp.master.code), 'vendor_comparison'], format, 'comparison', cmp.master.id);
}

/** Downloads the comparison exactly as shown in the compare view (same worksheets, columns, cells and colours) as an Excel file. */
export async function exportComparisonView(cmp: Comparison, sheets: ExportSheet[]): Promise<string> {
  const data: WorkbookExport = {
    info: { title: `Vendor comparison: ${cmp.master.name}`, facts: [['Package', cmp.master.name], ['Exported', stamp()]] },
    sheets,
  };
  const bytes = await (await import('./xlsx.js')).buildWorkbookXlsx(data, { infoSheet: false });
  return finish(bytes, [safePart(cmp.master.code), 'compare_view'], 'xlsx', 'comparison', cmp.master.id);
}
