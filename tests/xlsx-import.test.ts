import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { docToUniver } from '../src/live/sheet/adapter.js';
import { parseWorkbook } from '../src/live/sheet/xlsx-import.js';
import { saveSheetDocumentSchema } from '../shared/sheet-document.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function buildWorkbook(): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const a = wb.addWorksheet('Technical');
  a.columns = [{ width: 30 }, { width: 14 }, { width: 12 }, { width: 20 }];
  a.getRow(1).values = ['Item', 'Qty', 'Rate', 'Make'];
  a.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 12, name: 'Calibri' };
  a.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
  a.getRow(1).height = 30;
  a.addRow(['Cable 4mm', 10, 12.5, 'ABB']);
  a.addRow(['Lamp', 4, 8, 'Siemens']);
  a.addRow(['Total', { formula: 'SUM(B2:B3)', result: 14 }, { formula: 'B4*C2', result: 140 }, null]);
  a.getCell('C2').numFmt = '#,##0.00';
  a.getCell('A5').value = { richText: [{ text: 'Bold ', font: { bold: true } }, { text: 'plain' }] };
  a.getCell('A6').value = { text: 'Vendor site', hyperlink: 'https://example.test' };
  a.getCell('B6').value = new Date(Date.UTC(2026, 11, 4));
  a.getCell('B6').numFmt = 'dd-mmm-yyyy';
  a.getCell('A7').note = 'a comment';
  a.mergeCells('A8:D8');
  a.getCell('A8').value = 'Merged banner';
  a.getCell('A8').alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  a.getCell('A8').border = { top: { style: 'thin', color: { argb: 'FF000000' } }, bottom: { style: 'double' } };
  a.views = [{ state: 'frozen', xSplit: 1, ySplit: 1 }];
  for (let r = 2; r <= 3; r++) a.getCell(`D${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"ABB,Siemens,Schneider"'] };
  a.getCell('B2').dataValidation = { type: 'whole', operator: 'between', formulae: [1, 100] };
  a.getCell('C2').dataValidation = { type: 'date', operator: 'greaterThan', formulae: [new Date(Date.UTC(2020, 0, 1))] };
  a.addConditionalFormatting({ ref: 'B2:B3', rules: [{ type: 'cellIs', operator: 'greaterThan', formulae: [5], priority: 1, style: { font: { color: { argb: 'FFFF0000' } } } }] });
  const img = wb.addImage({ buffer: PNG as unknown as ExcelJS.Buffer, extension: 'png' });
  a.addImage(img, { tl: { col: 5, row: 1 }, ext: { width: 20, height: 20 } });

  const b = wb.addWorksheet('Commercial');
  b.addRow(['Terms', 'Value']);
  b.addRow(['Currency', 'INR']);
  const buf = await wb.xlsx.writeBuffer();
  return buf as unknown as ArrayBuffer;
}

describe('XLSX import', () => {
  it('imports every sheet in order with values, formulas, merges, widths, heights, styles and freeze panes', async () => {
    const result = await parseWorkbook(await buildWorkbook(), 'test.xlsx', randomUUID);
    expect(result.errors).toEqual([]);
    expect(result.sheets.map((s) => s.name)).toEqual(['Technical', 'Commercial']);
    const t = result.sheets[0]!.doc;
    expect(t.columns).toHaveLength(4);
    expect(t.columns[0]!.width).toBe(30 * 7 + 5);
    expect(t.rows[0]!.height).toBe(40); // 30 pt -> 40 px
    const at = (r: number, c: number) => t.cells.find((x) => x.r === r && x.c === c);
    expect(at(0, 0)?.v).toBe('Item');
    expect(at(1, 2)?.v).toBe(12.5);
    expect(at(3, 1)).toMatchObject({ f: '=SUM(B2:B3)', v: 14 });
    expect(at(3, 2)).toMatchObject({ f: '=B4*C2', v: 140 });
    expect(t.config.merges).toContainEqual({ r1: 7, r2: 7, c1: 0, c2: 3 });
    expect(t.config).toMatchObject({ freezeRows: 1, freezeColumns: 1 });
    // styles: bold white text on a dark fill, kept as Univer style keys
    const head = at(0, 0)!;
    expect(t.styles[head.s!]).toMatchObject({ bl: 1, cl: { rgb: '#FFFFFF' }, bg: { rgb: '#1F4E78' }, fs: 9, ff: 'Calibri' });
    expect(t.styles[at(7, 0)!.s!]).toMatchObject({ ht: 2, vt: 2, tb: 3, bd: { t: { s: 1 }, b: { s: 7 } } });
    expect(t.styles[at(1, 2)!.s!]).toMatchObject({ n: { pattern: '#,##0.00' } });
    // dates become Excel serials with a date format
    expect(at(5, 1)?.v).toBe(46_360);
    expect(t.styles[at(5, 1)!.s!]).toMatchObject({ n: { pattern: 'dd-mmm-yyyy' } });
    expect(result.sheets[0]!.stats).toMatchObject({ rows: 8, columns: 4, formulas: 2, merges: 1 });
    expect(result.sheets[1]!.doc.cells.find((c) => c.v === 'INR')).toBeTruthy();
  });

  it('keeps dropdowns and validation rules as settings, and flattens rich text without losing the text', async () => {
    const result = await parseWorkbook(await buildWorkbook(), 'test.xlsx', randomUUID);
    const t = result.sheets[0]!.doc;
    const d2 = t.cells.find((x) => x.r === 1 && x.c === 3)!;
    expect(d2.p?.validation).toEqual({ type: 'list', options: ['ABB', 'Siemens', 'Schneider'] });
    expect(t.cells.find((x) => x.r === 1 && x.c === 1)!.p?.validation).toEqual({ type: 'number', integer: true, min: 1, max: 100 });
    expect(t.cells.find((x) => x.r === 4 && x.c === 0)?.v).toBe('Bold plain');
    expect(t.cells.find((x) => x.r === 5 && x.c === 0)?.v).toBe('Vendor site');
  });

  it('reports everything it cannot import instead of dropping it silently', async () => {
    const result = await parseWorkbook(await buildWorkbook(), 'test.xlsx', randomUUID);
    const features = result.unsupported.map((u) => u.feature);
    expect(features).toEqual(expect.arrayContaining(['Conditional formatting', 'Comments / notes']));
    expect(features).not.toContain('Images'); // a picture on the grid is imported now (see the next test)
    const warnings = result.warnings.map((w) => w.message).join('\n');
    expect(warnings).toMatch(/per-word formatting is flattened/);
    expect(warnings).toMatch(/hyperlink/);
    expect(warnings).not.toMatch(/Theme colours/); // default colours are not an approximation
    expect(warnings).toMatch(/Validation on C2 was not imported/); // date rules are not supported
    expect(warnings).toMatch(/formula/);
  });

  it('imports the pictures of a worksheet with their position and size', async () => {
    const result = await parseWorkbook(await buildWorkbook(), 'test.xlsx', randomUUID);
    const pics = result.sheets[0]!.images;
    expect(pics).toHaveLength(1);
    expect(pics[0]).toMatchObject({ col: 5, row: 1, colOffset: 0, rowOffset: 0, width: 20, height: 20 });
    expect(Buffer.from(pics[0]!.bytes).equals(PNG)).toBe(true);
    expect(result.warnings.map((w) => w.message).join('\n')).toMatch(/1 picture\(s\) will be imported/);
    expect(result.sheets[1]!.images).toEqual([]);
  });

  it('measures a picture stretched between two cells with the column widths and row heights of the file', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Drawing');
    ws.getColumn(1).width = 10; // 75 px
    ws.getColumn(2).width = 20; // 145 px
    ws.getRow(1).height = 30; // 40 px
    ws.getCell('A1').value = 'x';
    const img = wb.addImage({ buffer: PNG as unknown as ExcelJS.Buffer, extension: 'png' });
    ws.addImage(img, { tl: { col: 0, row: 0 } as never, br: { col: 2, row: 2 } as never, editAs: 'twoCell' } as never);
    const out = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
    const result = await parseWorkbook(out, 'two.xlsx', randomUUID);
    expect(result.sheets[0]!.images[0]).toMatchObject({ col: 0, row: 0, width: 75 + 145, height: 40 + 20 });
  });

  it('imports a picture placed inside a cell, fitted in that cell with a pixel of border around it', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Cell pics');
    ws.getColumn(2).width = 20; // 145 px
    ws.getRow(2).height = 75; // 100 px
    ws.getCell('A1').value = 'x';
    ws.getCell('B2').value = '#VALUE!';
    const plain = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(plain);
    const sheetXml = (await zip.file('xl/worksheets/sheet1.xml')!.async('string')).replace(/<c r="B2"/, '<c r="B2" vm="1"');
    expect(sheetXml).toContain('vm="1"');
    zip.file('xl/worksheets/sheet1.xml', sheetXml);
    zip.file('xl/media/cellpic1.png', PNG);
    zip.file('xl/metadata.xml', '<metadata xmlns:xlrd="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata"><metadataTypes count="1"><metadataType name="XLRICHVALUE" minSupportedVersion="120000"/></metadataTypes><futureMetadata name="XLRICHVALUE" count="1"><bk><extLst><ext uri="{3e2802c4-a4d2-4d8b-9148-e3be6c30e623}"><xlrd:rvb i="0"/></ext></extLst></bk></futureMetadata><valueMetadata count="1"><bk><rc t="1" v="0"/></bk></valueMetadata></metadata>');
    zip.file('xl/richData/rdrichvaluestructure.xml', '<rvStructures count="1"><s t="_localImage"><k n="_rvRel:LocalImageIdentifier" t="i"/><k n="CalcOrigin" t="i"/></s></rvStructures>');
    zip.file('xl/richData/rdrichvalue.xml', '<rvData count="1"><rv s="0"><v>0</v><v>5</v></rv></rvData>');
    zip.file('xl/richData/richValueRel.xml', '<richValueRels xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><rel r:id="rId1"/></richValueRels>');
    zip.file('xl/richData/_rels/richValueRel.xml.rels', '<Relationships><Relationship Id="rId1" Type="x" Target="../media/cellpic1.png"/></Relationships>');
    const out = (await zip.generateAsync({ type: 'arraybuffer' })) as ArrayBuffer;
    const result = await parseWorkbook(out, 'incell.xlsx', randomUUID);
    expect(result.errors).toEqual([]);
    const pics = result.sheets[0]!.images;
    expect(pics).toHaveLength(1);
    expect(pics[0]).toMatchObject({ col: 1, row: 1, colOffset: 1, rowOffset: 1, fitCell: { width: 143, height: 98 } });
    expect(Buffer.from(pics[0]!.bytes).equals(PNG)).toBe(true);
    expect(result.warnings.map((w) => w.message).join('\n')).toMatch(/sat inside a cell/);
    expect(result.unsupported.map((u) => u.feature)).not.toContain('Images');
    expect(result.sheets[0]!.doc.cells.some((c) => c.r === 1 && c.c === 1)).toBe(false); // the #VALUE! text Excel keeps next to the picture is dropped
  });

  it('refuses non-xlsx, corrupt and oversized input with a clear message', async () => {
    const notZip = await parseWorkbook(new TextEncoder().encode('a,b\n1,2').buffer as ArrayBuffer, 'data.csv', randomUUID);
    expect(notZip.errors[0]?.message).toMatch(/not an \.xlsx/);
    const broken = await parseWorkbook(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4]).buffer as ArrayBuffer, 'broken.xlsx', randomUUID);
    expect(broken.errors.length).toBeGreaterThan(0);
    expect(broken.sheets).toEqual([]);
    // No fixed size cap any more: a big non-xlsx buffer is refused for what it is, not for its size.
    const big = await parseWorkbook(new ArrayBuffer(11 * 1024 * 1024), 'big.xlsx', randomUUID);
    expect(big.errors[0]?.message).toMatch(/not an \.xlsx/);
  });

  it('blocks a sheet that exceeds the supported size instead of truncating it', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Wide');
    ws.getRow(1).values = Array.from({ length: 201 }, (_, i) => i);
    const buf = (await wb.xlsx.writeBuffer()) as unknown as ArrayBuffer;
    const result = await parseWorkbook(buf, 'wide.xlsx', randomUUID);
    expect(result.sheets[0]!.errors[0]).toMatch(/201 columns/);
    expect(result.errors.some((e) => e.sheet === 'Wide')).toBe(true);
  });

  it('produces documents the server accepts and the editor can open', async () => {
    const result = await parseWorkbook(await buildWorkbook(), 'test.xlsx', randomUUID);
    for (const s of result.sheets) {
      const body = { baseRevision: 0, columns: s.doc.columns, rows: s.doc.rows, cells: s.doc.cells, styles: s.doc.styles, config: s.doc.config };
      const parsed = saveSheetDocumentSchema.safeParse(body);
      expect(parsed.success, JSON.stringify(parsed.error?.issues.slice(0, 3))).toBe(true);
      const { sheet } = docToUniver({ ...s.doc, sheetId: randomUUID() }, { padded: true, stylePrefix: 'x_' });
      expect(sheet.name).toBe(s.name);
    }
  });
});
