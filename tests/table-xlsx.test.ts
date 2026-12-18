import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildTableXlsx } from '../src/lib/export/table-xlsx.js';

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
});
