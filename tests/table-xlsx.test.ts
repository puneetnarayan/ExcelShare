import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildTableXlsx, buildTablesXlsx } from '../src/lib/export/table-xlsx.js';

describe('table export', () => {
  it('writes a header, borders, fitted widths and numbers as numbers', async () => {
    const bytes = await buildTableXlsx('Opening times', ['Date and time', 'Workbook', 'Loaded in (s)'], [['16-Dec-2026 06:23:03', 'BHQ · 2MVA_TRANSFORMER · SETONSITE', '3.4']]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Opening times')!;
    expect(ws.getRow(1).values).toEqual([undefined, 'Date and time', 'Workbook', 'Loaded in (s)']);
    expect(ws.getCell('C2').value).toBe(3.4);
    expect(ws.getCell('A2').border?.left?.style).toBe('thin');
    expect(ws.getColumn(2).width).toBeGreaterThan(30);
    expect(ws.getCell('A1').font?.bold).toBe(true);
  });

  it('can colour the header', async () => {
    const bytes = await buildTableXlsx('T', ['A'], [['x']], { headerColor: 'FFF97316' });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
    expect(wb.getWorksheet('T')!.getCell('A1').fill).toMatchObject({ fgColor: { argb: 'FFF97316' } });
  });

  it('writes the view (with shaded group headings) first and the full data second, orange headers, formats and borders', async () => {
    const bytes = await buildTablesXlsx(
      [
        { name: 'View', header: ['Name', 'MB'], rows: [{ group: 'Siemens (2)', depth: 1, fill: 'FFCDEED6' }, ['A', '1.5'], ['B', '0.25']], numberFormats: [undefined, '0.000'] },
        { name: 'All data', header: ['Name', 'MB'], rows: [['A', '1.5'], ['B', '0.25'], ['C', '3']] },
      ],
      { headerColor: 'FFF97316' },
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['View', 'All data']);
    expect(wb.views[0]?.activeTab).toBe(0);
    const view = wb.getWorksheet('View')!;
    expect(view.getCell('A1').fill).toMatchObject({ fgColor: { argb: 'FFF97316' } });
    expect(view.getCell('A2').value).toBe('Siemens (2)');
    expect(view.getCell('A2').fill).toMatchObject({ fgColor: { argb: 'FFCDEED6' } });
    expect(view.getCell('A2').alignment?.indent).toBe(2);
    expect(view.getCell('B2').isMerged).toBe(true); // the heading spans the row
    expect(view.getCell('B3').value).toBe(1.5);
    expect(view.getCell('B3').numFmt).toBe('0.000');
    expect(view.getCell('A3').border?.bottom?.style).toBe('thin');
    expect(view.autoFilter).toBeUndefined(); // merged heading rows do not mix with a filter
    const all = wb.getWorksheet('All data')!;
    expect(all.rowCount).toBe(4);
    expect(all.getCell('A1').fill).toMatchObject({ fgColor: { argb: 'FFF97316' } });
    expect(all.autoFilter).toBeTruthy();
  });
});
