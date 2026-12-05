import type { UserOptions } from 'jspdf-autotable';
import type { CellScalar } from '../../../shared/cell-values.js';
import type { Comparison, ComparisonLine } from '../../../shared/schemas/comparison.js';
import { comparisonPending, diffLabel, lineItem, STATUS_TEXT, type ComparisonExportOptions } from './comparison-model.js';
import type { ExportSheet, WorkbookExport } from './types.js';
import { columnLetters, toExcelStyle } from './xlsx.js';

/*
 * PDF export (browser side, jsPDF + jspdf-autotable). A worksheet is drawn as a table: values, fonts, fills, text colour,
 * alignment, merged cells, column widths and row heights follow the sheet; wide sheets continue on further pages.
 * The built-in PDF fonts only cover Latin text, so characters outside it are replaced (₹ becomes "Rs."), see pdfText().
 */

const REPLACEMENTS: [RegExp, string][] = [
  [/₹/g, 'Rs.'],
  [/[‘’]/g, "'"],
  [/[“”]/g, '"'],
  [/[–—]/g, '-'],
  [/…/g, '...'],
  [/•/g, '*'],
  [/→/g, '->'],
  [/[✓✔]/g, 'v'],
];
/** Text the standard PDF fonts can draw (Latin-1); anything else becomes "?". */
export function pdfText(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  for (const [re, to] of REPLACEMENTS) s = s.replace(re, to);
  // eslint-disable-next-line no-control-regex
  return s.replace(/[^\x09\x0a\x20-\x7e\xa0-\xff]/g, '?');
}

/** Display text of a cell: honours simple number formats (decimals, %, thousands separator). */
export function displayValue(v: CellScalar | undefined, pattern?: string): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number' && pattern && pattern !== 'General' && pattern !== '@') {
    const pct = pattern.includes('%');
    const decimals = (/\.([0#]+)/.exec(pattern)?.[1] ?? '').length;
    const n = pct ? v * 100 : v;
    const text = pattern.includes(',') ? n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : n.toFixed(decimals);
    return pct ? `${text}%` : text;
  }
  return String(v);
}

const hex = (argb?: string): [number, number, number] | undefined => {
  if (!argb || argb.length < 8) return undefined;
  return [parseInt(argb.slice(2, 4), 16), parseInt(argb.slice(4, 6), 16), parseInt(argb.slice(6, 8), 16)];
};

async function libs() {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  return { jsPDF, autoTable };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function footers(doc: any, label: string) {
  const pages = doc.getNumberOfPages();
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(7);
    doc.setTextColor(120);
    doc.text(pdfText(label), 24, h - 14);
    doc.text(`Page ${i} of ${pages}`, w - 24, h - 14, { align: 'right' });
  }
}

const finalY = (doc: any, fallback: number): number => (doc.lastAutoTable?.finalY ?? fallback) as number;

function sheetTable(doc: any, autoTable: any, sh: ExportSheet, startY: number) {
  const nCols = Math.max(sh.columns.length, ...sh.cells.map((c) => c.c + 1), 1);
  const nRows = Math.max(sh.rows.length, ...sh.cells.map((c) => c.r + 1), 1);
  const byPos = new Map(sh.cells.map((c) => [`${c.r}|${c.c}`, c]));
  // merge bookkeeping: top-left cell carries the span, the covered cells are left out of the row
  const spanAt = new Map<string, { rowSpan: number; colSpan: number }>();
  const covered = new Set<string>();
  for (const m of sh.config.merges) {
    spanAt.set(`${m.r1}|${m.c1}`, { rowSpan: m.r2 - m.r1 + 1, colSpan: m.c2 - m.c1 + 1 });
    for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) if (r !== m.r1 || c !== m.c1) covered.add(`${r}|${c}`);
  }
  const body: any[][] = [];
  for (let r = 0; r < nRows; r++) {
    const line: any[] = [];
    const minH = sh.rows[r]?.height ? Math.max(8, sh.rows[r]!.height! * 0.6) : 0;
    for (let c = 0; c < nCols; c++) {
      if (covered.has(`${r}|${c}`)) continue;
      const cell = byPos.get(`${r}|${c}`);
      const style = cell?.s ? toExcelStyle(sh.styles[cell.s] as any) : {};
      const shown = cell ? (cell.v !== null && cell.v !== undefined && cell.v !== '' ? displayValue(cell.v, (style as any).numFmt) : cell.f ?? '') : '';
      const font: any = (style as any).font ?? {};
      const styles: any = { minCellHeight: minH };
      const fill = hex((style as any).fill?.fgColor?.argb);
      if (fill) styles.fillColor = fill;
      const tc = hex(font.color?.argb);
      if (tc) styles.textColor = tc;
      if (font.bold || font.italic) styles.fontStyle = font.bold && font.italic ? 'bolditalic' : font.bold ? 'bold' : 'italic';
      const al = (style as any).alignment;
      if (al?.horizontal === 'center' || al?.horizontal === 'right') styles.halign = al.horizontal;
      if (al?.vertical === 'middle' || al?.vertical === 'bottom') styles.valign = al.vertical;
      const span = spanAt.get(`${r}|${c}`);
      line.push({ content: pdfText(shown), styles, ...(span ? { rowSpan: span.rowSpan, colSpan: span.colSpan } : {}) });
    }
    body.push(line);
  }
  const columnStyles: any = {};
  for (let c = 0; c < nCols; c++) columnStyles[c] = { cellWidth: Math.max(26, Math.min(260, (sh.columns[c]?.width ?? 88) * 0.6)) };
  autoTable(doc, {
    startY,
    head: [Array.from({ length: nCols }, (_, c) => columnLetters(c + 1))],
    body,
    theme: 'grid',
    margin: { left: 24, right: 24, top: 30, bottom: 28 },
    styles: { fontSize: 7.5, cellPadding: 2, lineColor: [210, 214, 220], lineWidth: 0.4, overflow: 'linebreak', valign: 'top' },
    headStyles: { fillColor: [235, 238, 243], textColor: [60, 70, 90], fontStyle: 'bold', halign: 'center' },
    columnStyles,
    horizontalPageBreak: true,
    horizontalPageBreakRepeat: undefined,
    rowPageBreak: 'avoid',
  });
}

export async function buildWorkbookPdf(data: WorkbookExport): Promise<ArrayBuffer> {
  const { jsPDF, autoTable } = await libs();
  const doc: any = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setProperties({ title: pdfText(data.info.title), creator: 'BHQ Vendor Management' });
  doc.setFontSize(15);
  doc.setTextColor(20, 30, 60);
  doc.text(pdfText(data.info.title), 24, 36);
  doc.setFontSize(8.5);
  doc.setTextColor(80);
  let y = 52;
  for (const [k, v] of data.info.facts) {
    doc.text(pdfText(`${k}: ${v}`), 24, y);
    y += 11;
  }
  data.sheets.forEach((sh, i) => {
    if (i > 0 || y > 120) doc.addPage();
    const top = i > 0 || y > 120 ? 40 : y + 8;
    doc.setFontSize(11);
    doc.setTextColor(20, 30, 60);
    doc.text(pdfText(`Worksheet: ${sh.name}`), 24, top);
    sheetTable(doc, autoTable, sh, top + 8);
  });
  footers(doc, data.info.title);
  return doc.output('arraybuffer') as ArrayBuffer;
}

const FILL: Record<string, [number, number, number]> = { differ: [254, 243, 199], lowest: [209, 250, 229], highest: [255, 228, 230], pending: [254, 226, 226] };

export async function buildComparisonPdf(cmp: Comparison, options: ComparisonExportOptions, exportedBy?: string): Promise<ArrayBuffer> {
  const { jsPDF, autoTable } = await libs();
  const doc: any = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const title = `Vendor comparison: ${cmp.master.name}`;
  doc.setProperties({ title: pdfText(title), creator: 'BHQ Vendor Management' });
  doc.setFontSize(15);
  doc.setTextColor(20, 30, 60);
  doc.text(pdfText(title), 24, 36);
  doc.setFontSize(8.5);
  doc.setTextColor(80);
  const facts = [
    `Master workbook: ${cmp.master.name} (${cmp.master.code})   Category: ${cmp.master.categoryName} (${cmp.master.categoryCode})`,
    `Vendors compared: ${cmp.vendors.length}   Fields: ${cmp.totals.lines}   Different: ${cmp.totals.different}   Not answered by all: ${cmp.lines.filter((l) => l.values.some((v) => v === null)).length}`,
    `Exported ${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC${exportedBy ? ` by ${exportedBy}` : ''}`,
  ];
  facts.forEach((f, i) => doc.text(pdfText(f), 24, 52 + i * 11));
  let y = 52 + facts.length * 11 + 8;
  const heading = (text: string) => {
    doc.setFontSize(11);
    doc.setTextColor(20, 30, 60);
    doc.text(pdfText(text), 24, y);
    y += 6;
  };
  const common: UserOptions = { theme: 'grid', margin: { left: 24, right: 24, top: 30, bottom: 28 }, styles: { fontSize: 8, cellPadding: 3, lineColor: [210, 214, 220], lineWidth: 0.4 }, headStyles: { fillColor: [30, 58, 95], textColor: 255, fontStyle: 'bold' }, rowPageBreak: 'avoid' };

  if (options.summary) {
    heading('Vendor status');
    autoTable(doc, {
      ...common,
      startY: y,
      head: [['Vendor', 'Workbook', 'Status', 'Submission', 'Completion', 'Answered', 'Mandatory pending']],
      body: cmp.vendors.map((v): any[] => [pdfText(`${v.vendorName} (${v.vendorCode})`), pdfText(v.workbookCode), STATUS_TEXT[v.status] ?? v.status, v.submission ? `Round ${v.submission.round}: ${v.submission.status.toLowerCase()}` : '-', `${v.completionPct}%`, `${v.filledCells} of ${v.inputCells}`, { content: String(v.pendingRequired), styles: v.pendingRequired > 0 ? { textColor: [185, 28, 28], fontStyle: 'bold' } : {} }]),
    });
    y = finalY(doc, y) + 18;
  }

  if (options.lines !== 'none') {
    const lines: ComparisonLine[] = options.lines === 'differences' ? cmp.lines.filter((l) => l.diff === 'different') : cmp.lines;
    if (y > 440) {
      doc.addPage();
      y = 40;
    }
    heading(options.lines === 'differences' ? `Differences (${lines.length})` : `All compared fields (${lines.length})`);
    autoTable(doc, {
      ...common,
      startY: y,
      head: [['Item', 'Field', ...cmp.vendors.map((v) => pdfText(v.vendorName)), 'Result']],
      body: lines.map((l): any[] => [
        { content: pdfText(`${lineItem(l)}${cmp.sheets.length > 1 ? ` (${l.sheetName}, row ${l.row})` : ` (row ${l.row})`}`), styles: l.diff === 'different' ? { fillColor: FILL.differ } : {} },
        { content: pdfText(`${l.field}${l.required ? ' *' : ''}`), styles: l.diff === 'different' ? { fillColor: FILL.differ } : {} },
        ...l.values.map((v, i) =>
          v === null
            ? { content: 'pending', styles: { textColor: [185, 28, 28], fontStyle: 'italic', fillColor: FILL.pending } }
            : { content: pdfText(typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v), styles: l.lowest.includes(i) ? { fillColor: FILL.lowest } : l.highest.includes(i) ? { fillColor: FILL.highest } : {} },
        ),
        { content: diffLabel(l.diff), styles: l.diff === 'different' ? { fillColor: FILL.differ, fontStyle: 'bold' } : {} },
      ]),
      didDrawPage: () => undefined,
    });
    y = finalY(doc, y) + 18;
  }

  if (options.pending) {
    const rows = comparisonPending(cmp);
    if (y > 440) {
      doc.addPage();
      y = 40;
    }
    heading(`Pending fields (${rows.length})`);
    autoTable(doc, {
      ...common,
      startY: y,
      head: [['Vendor', 'Worksheet', 'Row', 'Item', 'Field', 'Mandatory']],
      body: rows.map((p) => [pdfText(p.vendorName), pdfText(p.sheetName), String(p.row), pdfText(p.item), pdfText(p.field), p.mandatory ? 'Yes' : 'No']),
    });
  }
  footers(doc, title);
  return doc.output('arraybuffer') as ArrayBuffer;
}
