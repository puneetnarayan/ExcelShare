/** A plain table as an Excel file: bold shaded header (kept in view while scrolling), cell borders, column widths fitted to the text, numbers stored as numbers. */
export async function buildTableXlsx(sheetName: string, header: string[], rows: string[][], opts: { headerColor?: string } = {}): Promise<Uint8Array> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
  const border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } } as const;
  const isNumber = (v: string) => /^-?\d+(\.\d+)?$/.test(v);
  const widths = header.map((h) => longest(h));
  ws.addRow(header).eachCell((cell) => {
    cell.font = { name: 'Calibri', size: 10, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.headerColor ?? 'FFE8EEF5' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = border;
  });
  for (const r of rows) {
    const row = ws.addRow(r.map((v) => (isNumber(v) ? Number(v) : v)));
    r.forEach((v, i) => {
      widths[i] = Math.max(widths[i] ?? 0, longest(v));
      const cell = row.getCell(i + 1);
      cell.font = { name: 'Calibri', size: 10 };
      cell.border = border;
      cell.alignment = { vertical: 'top', horizontal: isNumber(v) ? 'center' : 'left', wrapText: false };
    });
  }
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = Math.min(70, Math.max(8, w + 2))));
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: header.length } };
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

/** Width in characters of the longest line of a cell text. */
function longest(v: string): number {
  return v.split(/\r?\n/).reduce((n, line) => Math.max(n, line.length), 0);
}
