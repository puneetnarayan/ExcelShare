import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { Comparison } from '../shared/schemas/comparison.js';
import { exportFileName, excelSheetNames } from '../src/lib/export/names.js';
import { buildComparisonPdf, buildWorkbookPdf, displayValue, pdfText } from '../src/lib/export/pdf.js';
import type { ExportSheet, WorkbookExport } from '../src/lib/export/types.js';
import { buildComparisonXlsx, buildWorkbookXlsx, toExcelStyle } from '../src/lib/export/xlsx.js';
import { parseWorkbook } from '../src/live/sheet/xlsx-import.js';

const col = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), header: 'Col', dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, width: 88, choices: [] as string[], defaultValue: null, currency: null, validation: null, ...over }) as ExportSheet['columns'][number];
const row = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), height: null, vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false, ...over }) as ExportSheet['rows'][number];

function sampleSheet(): ExportSheet {
  return {
    name: 'Technical: Specs?',
    columns: [col({ header: 'Item', width: 215 }), col({ header: 'Qty', dataType: 'NUMBER', owner: 'VENDOR', width: 75, validation: { type: 'number', min: 1, max: 100, integer: true } }), col({ header: 'Make', dataType: 'SELECT', owner: 'VENDOR', choices: ['ABB', 'Siemens'], width: 110 }), col({ header: 'Due', dataType: 'DATE', owner: 'VENDOR' })],
    rows: [row({ height: 40 }), row(), row(), row()],
    cells: [
      { r: 0, c: 0, v: 'Heading', s: 'head' },
      { r: 1, c: 0, v: 'Cable 4mm' },
      { r: 1, c: 1, v: 10, s: 'num' },
      { r: 1, c: 2, v: 'ABB' },
      { r: 1, c: 3, v: '2026-12-04' },
      { r: 2, c: 0, v: 'Total' },
      { r: 2, c: 1, v: 10, f: '=SUM(B2:B2)' },
      { r: 3, c: 0, v: 'Rs 5 ₹ note' },
    ],
    styles: {
      head: { bl: 1, it: 1, fs: 14, cl: { rgb: '#FFFFFF' }, bg: { rgb: '#1F4E78' }, ht: 2, vt: 2, tb: 3, bd: { b: { s: 1, cl: { rgb: '#000000' } } } },
      num: { n: { pattern: '#,##0.00' } },
    },
    config: { merges: [{ r1: 0, r2: 0, c1: 0, c2: 2 }], freezeRows: 1, freezeColumns: 1 },
  };
}
const data = (): WorkbookExport => ({ info: { title: 'PLC master', facts: [['Workbook', 'PLC master (BHQ_PLC)'], ['Status', 'PUBLISHED']] }, sheets: [sampleSheet(), { ...sampleSheet(), name: 'technical: specs?' }] });

describe('Phase 8: file names', () => {
  it('builds clear, safe names', () => {
    expect(exportFileName(['BHQ_PLC_ABB'], 'xlsx', new Date(2026, 11, 5, 14, 7))).toBe('20261205_1407_BHQ_PLC_ABB.xlsx');
    expect(exportFileName(['BHQ', 'PLC package', 'ABB Ltd', ''], 'xlsx', new Date(2026, 10, 4, 9, 5))).toBe('20261104_0905_BHQ_PLC_package_ABB_Ltd.xlsx');
    expect(exportFileName(['BHQ PLC', 'vendor comparison'], 'pdf', new Date(2026, 0, 9, 9, 5))).toBe('20260109_0905_BHQ_PLC_vendor_comparison.pdf');
    expect(exportFileName(['../../etc/passwd'], 'xlsx', new Date(2026, 0, 1))).not.toContain('/');
  });
  it('makes Excel-legal unique sheet names', () => {
    const n = excelSheetNames(['Technical: Specs?', 'technical: specs?', 'A'.repeat(40), '']);
    expect(n[0]).toBe('Technical_ Specs_');
    expect(new Set(n.map((x) => x.toLowerCase())).size).toBe(4);
    expect(n.every((x) => x.length <= 31 && !/[[\]:*?/\\]/.test(x))).toBe(true);
  });
});

describe('Phase 8: Excel export of a workbook', () => {
  it('keeps names, values, formulas, formats, merges, widths, heights, freeze and validation', async () => {
    const buf = await buildWorkbookXlsx(data(), { infoSheet: true });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Technical_ Specs_', 'technical_ specs_ (2)', 'Export info']);
    const ws = wb.worksheets[0]!;
    expect(ws.getCell('A2').value).toBe('Cable 4mm');
    expect(ws.getCell('B2').value).toBe(10);
    expect(ws.getCell('B2').numFmt).toBe('#,##0.00');
    expect(ws.getCell('B3').value).toMatchObject({ formula: 'SUM(B2:B2)', result: 10 });
    expect(ws.getCell('D2').value).toEqual(new Date('2026-12-04T00:00:00.000Z'));
    expect(ws.getCell('D2').numFmt).toBe('yyyy-mm-dd');
    const head = ws.getCell('A1');
    expect(head.font).toMatchObject({ bold: true, italic: true, size: 9, name: 'Calibri', color: { argb: 'FFFFFFFF' } });
    expect(head.fill).toMatchObject({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } });
    expect(head.alignment).toMatchObject({ horizontal: 'center', vertical: 'middle', wrapText: true });
    expect(head.border.bottom).toMatchObject({ style: 'thin' });
    expect(ws.model.merges).toEqual(['A1:C1']);
    expect(ws.getColumn(1).width).toBeCloseTo((215 - 5) / 7, 1);
    expect(ws.getRow(1).height).toBeCloseTo(30, 1); // 40 px
    expect(ws.views[0]).toMatchObject({ state: 'frozen', xSplit: 1, ySplit: 1 });
    expect(ws.getCell('C2').dataValidation).toMatchObject({ type: 'list', formulae: ['"ABB,Siemens"'] });
    expect(ws.getCell('B2').dataValidation).toMatchObject({ type: 'whole', operator: 'between', formulae: [1, 100] });
  });

  it('fits every row to its text, wrapping long and multi-line cells', async () => {
    const sheet: ExportSheet = { name: 'Fit', columns: [col({ header: 'Note', width: 100 })], rows: [row(), row()], cells: [{ r: 0, c: 0, v: 'Vendor comment\ndt:\nthird line' }, { r: 1, c: 0, v: 'word '.repeat(60) }], styles: {}, config: { merges: [], freezeRows: 0, freezeColumns: 0 } } as unknown as ExportSheet;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildWorkbookXlsx({ info: { title: 't', facts: [] }, sheets: [sheet] }, { infoSheet: false }));
    const ws = wb.worksheets[0]!;
    expect(ws.getCell('A1').alignment?.wrapText).toBe(true);
    expect(ws.getRow(1).height ?? 0).toBeGreaterThan(30);
    expect(ws.getRow(2).height ?? 0).toBeGreaterThan(ws.getRow(1).height ?? 0);
  });

  it('leaves the last column open when its heading has JSW in it, even where the row is locked', async () => {
    const base = sampleSheet();
    const sheet = { ...base, columns: [...base.columns.slice(0, 3), col({ header: 'JSW comments dt 01-01-26', owner: 'MASTER' })], cells: [...base.cells, { r: 0, c: 3, v: 'JSW comments dt 01-01-26' }], rows: [row(), row(), row({ isLocked: true }), row({ vendorEditable: false })] } as unknown as ExportSheet;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildWorkbookXlsx({ info: { title: 't', facts: [] }, sheets: [sheet] }, { infoSheet: false, protect: { canEdit: false } }));
    const ws = wb.worksheets[0]!;
    expect(ws.getCell('D2').protection?.locked).toBe(false);
    expect(ws.getCell('D3').protection?.locked).toBe(false);
    expect(ws.getCell('D1').protection?.locked ?? true).toBe(true); // the heading stays locked
    expect(ws.getCell('A2').protection?.locked ?? true).toBe(true);
    expect(ws.getCell('D1').numFmt).toContain('\u{1F513}');
  });

  it('protects the worksheet and unlocks only the cells the viewer may edit', async () => {
    const sheet = { ...sampleSheet(), cells: [...sampleSheet().cells, { r: 0, c: 3, v: 'Due' }], rows: [row(), row(), row({ isLocked: true }), row({ vendorEditable: false })] } as ExportSheet;
    const load = async (canEdit: boolean) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await buildWorkbookXlsx({ info: { title: 't', facts: [] }, sheets: [sheet] }, { infoSheet: false, protect: { canEdit } }));
      return wb.worksheets[0]!;
    };
    const ws = await load(true);
    expect(((ws) as unknown as { sheetProtection?: unknown }).sheetProtection).toBeTruthy();
    expect(ws.getCell('A2').protection?.locked ?? true).toBe(true); // master-owned column
    expect(ws.getCell('B2').protection?.locked).toBe(false); // vendor column, open row
    expect(ws.getCell('B3').protection?.locked ?? true).toBe(true); // locked row
    expect(ws.getCell('D4').protection?.locked ?? true).toBe(true); // row the vendor may not edit
    expect(((ws) as unknown as { sheetProtection?: { selectLockedCells?: boolean } }).sheetProtection?.selectLockedCells).toBe(false); // locked cells cannot be selected or copied
    expect(((ws) as unknown as { sheetProtection?: { formatColumns?: boolean; formatRows?: boolean } }).sheetProtection?.formatColumns).toBe(true);
    expect(((ws) as unknown as { sheetProtection?: { formatRows?: boolean } }).sheetProtection?.formatRows).toBe(true); // ...and row heights // column widths can still be changed
    expect(ws.getCell('A1').numFmt).toContain('\u{1F512}'); // a closed padlock after the heading of a locked column
    expect(ws.getCell('D1').numFmt).toContain('\u{1F513}'); // an open padlock after the heading of a column the vendor fills in
    expect(ws.getCell('A2').numFmt ?? '').not.toContain('\u{1F512}'); // none on the cells below
    expect(ws.getCell('A1').value).toBe('Heading'); // the value itself is unchanged
    const ro = await load(false);
    expect(((ro) as unknown as { sheetProtection?: unknown }).sheetProtection).toBeTruthy();
    expect(ro.getCell('B2').protection?.locked ?? true).toBe(true);
    const plain = new ExcelJS.Workbook();
    await plain.xlsx.load(await buildWorkbookXlsx({ info: { title: 't', facts: [] }, sheets: [sheet] }, { infoSheet: false }));
    expect(((plain.worksheets[0]!) as unknown as { sheetProtection?: unknown }).sheetProtection).toBeFalsy();
  });

  it('adds an info sheet that lists every column with its owner and options', async () => {
    const buf = await buildWorkbookXlsx(data(), { infoSheet: true });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const info = wb.getWorksheet('Export info')!;
    const text = JSON.stringify(info.getSheetValues());
    expect(text).toContain('PLC master (BHQ_PLC)');
    expect(text).toContain('Make');
    expect(text).toContain('Vendor');
    expect(text).toContain('ABB, Siemens');
    const without = new ExcelJS.Workbook();
    await without.xlsx.load(await buildWorkbookXlsx(data(), { infoSheet: false }));
    expect(without.worksheets).toHaveLength(2);
  });

  it('round-trips through the importer (values, formula, merge, freeze)', async () => {
    const buf = await buildWorkbookXlsx({ ...data(), sheets: [sampleSheet()] }, { infoSheet: false });
    const res = await parseWorkbook(buf, 'x.xlsx');
    expect(res.errors).toEqual([]);
    const doc = res.sheets[0]!.doc;
    const at = (r: number, c: number) => doc.cells.find((x) => x.r === r && x.c === c);
    expect(at(1, 0)?.v).toBe('Cable 4mm');
    expect(at(2, 1)?.f).toBe('=SUM(B2:B2)');
    expect(doc.config.merges).toEqual([{ r1: 0, r2: 0, c1: 0, c2: 2 }]);
    expect(doc.config.freezeRows).toBe(1);
    expect(doc.config.freezeColumns).toBe(1);
  });

  it('maps Univer styles to Excel styles (colours as rgb(), borders, wrap)', () => {
    const s = toExcelStyle({ cl: { rgb: 'rgb(255, 0, 0)' }, bg: { rgb: '#abc' }, bd: { t: { s: 8, cl: { rgb: '#00ff00' } } }, ul: { s: 1 }, st: { s: 1 }, ht: 3, vt: 3 });
    expect(s.font).toMatchObject({ color: { argb: 'FFFF0000' }, underline: true, strike: true });
    expect(s.fill).toMatchObject({ fgColor: { argb: 'FFAABBCC' } });
    expect(s.border?.top).toMatchObject({ style: 'medium', color: { argb: 'FF00FF00' } });
    expect(s.alignment).toMatchObject({ horizontal: 'right', vertical: 'bottom' });
    expect(toExcelStyle(undefined)).toEqual({ font: { name: 'Calibri', size: 9 } });
  });
});

const comparison = (): Comparison => ({
  master: { id: randomUUID(), name: 'PLC master', code: 'BHQ_PLC_MASTER', status: 'PUBLISHED', categoryCode: 'BHQ_PLC', categoryName: 'PLC' },
  sheets: [{ id: 's1', name: 'Technical' }],
  assigned: [],
  vendors: [
    { vendorWorkbookId: 'w1', vendorId: 'v1', vendorCode: 'ABB', vendorName: 'ABB', workbookCode: 'BHQ_PLC_ABB', fileName: 'BHQ_PLC_ABB.xlsx', status: 'SUBMITTED', submission: { round: 1, status: 'SUBMITTED', submittedAt: '2026-12-05T10:00:00Z' }, lastActivityAt: null, inputCells: 4, filledCells: 4, completionPct: 100, requiredCells: 2, requiredFilled: 2, pendingRequired: 0, rowsTotal: 0, rowsClosed: 0 },
    { vendorWorkbookId: 'w2', vendorId: 'v2', vendorCode: 'SIE', vendorName: 'Siemens', workbookCode: 'BHQ_PLC_SIE', fileName: 'BHQ_PLC_SIE.xlsx', status: 'IN_PROGRESS', submission: null, lastActivityAt: null, inputCells: 4, filledCells: 2, completionPct: 50, requiredCells: 2, requiredFilled: 1, pendingRequired: 1, rowsTotal: 0, rowsClosed: 0 },
  ],
  lines: [
    { sheetId: 's1', sheetName: 'Technical', rowId: 'r1', columnId: 'c1', row: 1, field: 'Price', dataType: 'NUMBER', required: true, context: [{ header: 'Item', value: 'Cable' }], values: [100, 90], diff: 'different', lowest: [1], highest: [0] },
    { sheetId: 's1', sheetName: 'Technical', rowId: 'r1', columnId: 'c2', row: 1, field: 'Make', dataType: 'TEXT', required: false, context: [{ header: 'Item', value: 'Cable' }], values: ['ABB', null], diff: 'partial', lowest: [], highest: [] },
    { sheetId: 's1', sheetName: 'Technical', rowId: 'r2', columnId: 'c1', row: 2, field: 'Price', dataType: 'NUMBER', required: true, context: [{ header: 'Item', value: 'Lamp ₹' }], values: [50, null], diff: 'partial', lowest: [], highest: [] },
    { sheetId: 's1', sheetName: 'Technical', rowId: 'r2', columnId: 'c2', row: 2, field: 'Make', dataType: 'TEXT', required: false, context: [{ header: 'Item', value: 'Lamp ₹' }], values: ['X', 'X'], diff: 'same', lowest: [], highest: [] },
  ],
  grid: [],
  totals: { lines: 4, different: 1, partial: 2, same: 1, empty: 0 },
  truncated: false,
});

describe('Phase 8: comparison report', () => {
  it('Excel: summary, comparison with differences / lowest / pending, and a pending list', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildComparisonXlsx(comparison(), { summary: true, lines: 'all', pending: true }, 'Admin'));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Comparison', 'Pending fields']);
    const sum = JSON.stringify(wb.getWorksheet('Summary')!.getSheetValues());
    expect(sum).toContain('Siemens');
    expect(sum).toContain('In progress');
    expect(sum).toContain('Round 1: submitted');
    const cmp = wb.getWorksheet('Comparison')!;
    expect(cmp.getRow(1).values).toEqual([undefined, 'Item', 'Worksheet', 'Row', 'Field', 'Mandatory', 'ABB (ABB)', 'Siemens (SIE)', 'Result']);
    expect(cmp.getCell('F2').value).toBe(100);
    expect(cmp.getCell('G2').value).toBe(90);
    expect(cmp.getCell('H2').value).toBe('Different');
    expect(cmp.getCell('G2').fill).toMatchObject({ fgColor: { argb: 'FFD1FAE5' } }); // lowest
    expect(cmp.getCell('F2').fill).toMatchObject({ fgColor: { argb: 'FFFFE4E6' } }); // highest
    expect(cmp.getCell('A2').fill).toMatchObject({ fgColor: { argb: 'FFFEF3C7' } }); // differing line
    expect(cmp.getCell('G3').value).toBe('pending');
    const pending = wb.getWorksheet('Pending fields')!;
    expect(pending.rowCount).toBe(3); // header + 2 pending Siemens fields
    expect(pending.getCell('F2').value).toBe('Price'); // mandatory first
    expect(pending.getCell('G2').value).toBe('Yes');
  });

  it('Excel: differences only, and optional sheets can be left out', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildComparisonXlsx(comparison(), { summary: false, lines: 'differences', pending: false }));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Comparison']);
    expect(wb.getWorksheet('Comparison')!.rowCount).toBe(2); // header + the one differing line
  });

  it('PDF: valid file with the vendors, differences and pending fields; unsupported characters are replaced', async () => {
    const pdf = Buffer.from(await buildComparisonPdf(comparison(), { summary: true, lines: 'all', pending: true }, 'Admin'));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const text = pdf.toString('latin1');
    for (const needle of ['Vendor comparison: PLC master', 'Siemens', 'BHQ_PLC_SIE', 'Different', 'pending', 'Pending fields \\(2\\)', 'Lamp Rs.']) expect(text, needle).toContain(needle);
    expect(text).not.toContain('₹');
  });
});

describe('Phase 8: PDF export of a workbook', () => {
  it('draws every worksheet with its values and a footer', async () => {
    const pdf = Buffer.from(await buildWorkbookPdf(data()));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const text = pdf.toString('latin1');
    for (const needle of ['PLC master', 'Worksheet: Technical: Specs?', 'Cable 4mm', 'Heading', '10.00', 'Rs 5 Rs. note', 'Page 1 of']) expect(text, needle).toContain(needle);
    expect((text.match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
  it('formats numbers like the sheet and cleans text', () => {
    expect(displayValue(1234.5, '#,##0.00')).toBe('1,234.50');
    expect(displayValue(0.256, '0.0%')).toBe('25.6%');
    expect(displayValue(true)).toBe('TRUE');
    expect(displayValue(null)).toBe('');
    expect(pdfText('₹ 5 – “x” 漢')).toBe('Rs. 5 - "x" ?');
  });
});

describe('every Excel download: borders, fitted rows, kept widths', () => {
  it('borders every cell of the used area, keeps the view widths and heights the text needs', async () => {
    const sheet: ExportSheet = {
      name: 'View',
      columns: [col({ width: 120 }), col({ width: 80 }), col({ width: 300 })],
      rows: [row(), row({ height: 14 }), row()],
      cells: [
        { r: 0, c: 0, v: 'Header', s: 'h' },
        { r: 1, c: 0, v: 'A long answer that needs several lines because the column is narrow and the text is wrapped', s: 'wrap' },
        { r: 2, c: 2, v: 'x', s: 'boxed' },
      ],
      styles: {
        h: { bg: { rgb: '#DBEAFE' }, cl: { rgb: '#000000' } },
        wrap: { tb: 3, bg: { rgb: '#FFF466' } },
        boxed: { bd: { l: { s: 8, cl: { rgb: '#FF0000' } } } },
      },
      config: { merges: [], freezeRows: 0, freezeColumns: 0 },
    };
    const bytes = await buildWorkbookXlsx({ info: { title: 't', facts: [] }, sheets: [sheet] }, { infoSheet: false });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes);
    const ws = wb.getWorksheet('View')!;
    // widths of the view are kept (pixels -> Excel units)
    expect(ws.getColumn(1).width).toBeCloseTo((120 - 5) / 7, 1);
    expect(ws.getColumn(3).width).toBeCloseTo((300 - 5) / 7, 1);
    // every cell of the used area has a border; a border already in the view stays as it is
    for (const a of ['A1', 'B1', 'C1', 'A2', 'B2', 'C2', 'A3', 'B3', 'C3']) {
      const b = ws.getCell(a).border;
      expect(b?.top?.style && b.bottom?.style && b.left?.style && b.right?.style, a).toBeTruthy();
    }
    expect(ws.getCell('C3').border?.left?.style).toBe('medium');
    // colours kept
    expect((ws.getCell('B1').fill as ExcelJS.FillPattern).fgColor?.argb).toBeUndefined();
    expect((ws.getCell('A1').fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFDBEAFE');
    expect((ws.getCell('A2').fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFFFF466');
    // the wrapped answer makes its row taller than the 14 px of the view
    expect(ws.getRow(2).height ?? 0).toBeGreaterThan(30);
  });
});

describe('vendor Excel: no id column, rows matched by their locked content', () => {
  it('writes no id column into the worksheet', async () => {
    const sheet = { ...sampleSheet(), sheetId: randomUUID() } as ExportSheet;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildWorkbookXlsx({ info: { title: 't', facts: [] }, sheets: [sheet] }, { infoSheet: false, embedIds: { vendorWorkbookId: randomUUID() } }));
    expect(wb.worksheets[0]!.columnCount).toBe(sheet.columns.length);
    expect(wb.worksheets.map((w) => w.state)).toContain('veryHidden');
  });

  it('aligns rows: equal rows anchor, an edited row is paired, a missing / extra row is not', async () => {
    const { alignRows } = await import('../server/services/returned-excel.js');
    const doc = [['Head', 'x'], ['Cable', 'a'], ['Lamp', 'b'], ['Switch', 'c']];
    const file = [['Head', 'x'], ['Cable CHANGED', 'a'], ['Switch', 'c'], ['Extra', 'z']];
    const { fileToDoc } = alignRows(doc, file, [0, 1, 2, 3]);
    expect(fileToDoc).toEqual([0, 1, 3, null]);
  });
});

describe('vendor name in the headings', () => {
  it('replaces the whole word "vendor", any case, and leaves other words alone', async () => {
    const { vendorize } = await import('../shared/vendor-name.js');
    expect(vendorize('Vendor comment\ndt: 04-11-2026', 'Schneider')).toBe('Schneider comment\ndt: 04-11-2026');
    expect(vendorize('the vendor said VENDOR; vendors stay', 'ABB')).toBe('the ABB said ABB; vendors stay');
    expect(vendorize('Vendor comment', '$& Ltd')).toBe('$& Ltd comment');
    expect(vendorize('Vendor comment', '  ')).toBe('Vendor comment');
  });
});


describe('Index worksheet', () => {
  const load = async (bytes: ArrayBuffer) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes);
    return wb;
  };
  const two = (): WorkbookExport => ({
    info: { title: 't', facts: [] },
    sheets: [
      { ...sampleSheet(), name: 'Technical', sheetId: randomUUID() },
      { ...sampleSheet(), name: "Owner's offer", sheetId: randomUUID(), extra: true },
    ],
  });

  it('is the first worksheet, links to every worksheet, and names the type; nothing changes without the option', async () => {
    const wb = await load(await buildWorkbookXlsx(two(), { infoSheet: true, index: true }));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Index', 'Technical', "Owner's offer", 'Export info']);
    const idx = wb.getWorksheet('Index')!;
    expect(idx.getCell('B2').value).toMatchObject({ text: 'Technical', hyperlink: "#'Technical'!A1" });
    expect(idx.getCell('B3').value).toMatchObject({ text: "Owner's offer", hyperlink: "#'Owner''s offer'!A1" });
    expect(idx.getCell('C2').value).toBe('Master sheet');
    expect(String(idx.getCell('C3').value)).toMatch(/^Extra sheet/);
    expect(idx.getCell('A1').fill).toMatchObject({ fgColor: { argb: 'FF1E3A5F' } });
    expect((idx as unknown as { sheetProtection?: unknown }).sheetProtection).toBeTruthy(); // nobody edits it
    const plain = await load(await buildWorkbookXlsx(two(), { infoSheet: false }));
    expect(plain.worksheets.map((w) => w.name)).toEqual(['Technical', "Owner's offer"]);
  });

  it('turns the text of A1 on every worksheet into the link back to the Index, and puts "Index" in an empty A1', async () => {
    const empty: ExportSheet = { ...sampleSheet(), name: 'Plain', cells: [{ r: 1, c: 0, v: 'x' }], config: { merges: [], freezeRows: 0, freezeColumns: 0 } };
    const num: ExportSheet = { ...sampleSheet(), name: 'Number', cells: [{ r: 0, c: 0, v: 42 }], config: { merges: [], freezeRows: 0, freezeColumns: 0 } };
    const wb = await load(await buildWorkbookXlsx({ info: { title: 't', facts: [] }, sheets: [sampleSheet(), empty, num] }, { infoSheet: false, index: true }));
    expect(wb.getWorksheet('Technical_ Specs_')!.getCell('A1').value).toMatchObject({ text: 'Heading', hyperlink: "#'Index'!A1" });
    expect(wb.getWorksheet('Plain')!.getCell('A1').value).toMatchObject({ text: 'Index', hyperlink: "#'Index'!A1" });
    expect(wb.getWorksheet('Number')!.getCell('A1').value).toBe(42); // a number is never replaced
  });

  it('keeps the name "Index" for itself when a worksheet is called Index, and leaves A1 clickable in a protected vendor file', async () => {
    const sh = { ...sampleSheet(), name: 'Index', sheetId: randomUUID() };
    const wb = await load(await buildWorkbookXlsx({ info: { title: 't', facts: [] }, sheets: [sh] }, { infoSheet: false, index: true, embedIds: { vendorWorkbookId: randomUUID() }, protect: { canEdit: true } }));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Index', 'Index (2)', '__bhq']);
    expect(wb.getWorksheet('Index (2)')!.getCell('A1').value).toMatchObject({ hyperlink: "#'Index'!A1" });
    expect(wb.getWorksheet('Index (2)')!.getCell('A1').protection?.locked).toBe(false);
    const hidden = wb.getWorksheet('__bhq')!;
    expect([hidden.getCell('A2').value, hidden.getCell('B2').value]).toEqual(['index', 'Index']);
  });

  it('is skipped when a returned vendor file is read (by name, also for the position fallback)', async () => {
    const { parseReturnedExcel } = await import('../src/lib/export/returned-excel.js');
    const sh = { ...sampleSheet(), name: 'Technical', sheetId: randomUUID() };
    const bytes = await buildWorkbookXlsx({ info: { title: 't', facts: [] }, sheets: [sh] }, { infoSheet: false, index: true, embedIds: { vendorWorkbookId: randomUUID() } });
    // Rename the worksheet in Excel: it is then found by its place, which must not be the Index.
    const wb = await load(bytes);
    wb.getWorksheet('Technical')!.name = 'Renamed by vendor';
    const back = await parseReturnedExcel((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    expect(back.sheets).toHaveLength(1);
    expect(back.sheets[0]!.rows[0]!.values[0]).toBe('Heading');
  });
});
