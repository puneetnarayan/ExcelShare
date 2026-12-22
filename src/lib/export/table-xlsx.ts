/** A plain table as an Excel file: bold shaded header (kept in view while scrolling), cell borders, column widths fitted to the text, numbers stored as numbers. */
export async function buildTableXlsx(sheetName: string, header: string[], rows: string[][], opts: { headerColor?: string } = {}): Promise<Uint8Array> {
  return buildTablesXlsx([{ name: sheetName, header, rows }], opts);
}

/** A row of the table, or (for a grouped view) a heading row that spans every column. `fill` is a colour like "FFCFE3FB". */
export type TableRow = string[] | { group: string; depth: number; fill?: string };
export interface TableSheet {
  name: string;
  header: string[];
  rows: TableRow[];
  /** Excel number format per column (for example "0.000"), used for cells that hold numbers. */
  numberFormats?: (string | undefined)[];
}

const isNumber = (v: string) => /^-?\d+(\.\d+)?$/.test(v);
const border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } } as const;

/**
 * Several tables in one Excel file: bold header (orange when asked) kept in view, cell borders, widths fitted to the text, numbers stored
 * as numbers. The first sheet is the one Excel opens on. Grouped views may contain heading rows (merged across the row, shaded, indented by level).
 */
export async function buildTablesXlsx(sheets: TableSheet[], opts: { headerColor?: string } = {}): Promise<Uint8Array> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  for (const sheet of sheets) {
    const { header, rows } = sheet;
    const ws = wb.addWorksheet(sheet.name.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
    const widths = header.map((h) => longest(h));
    ws.addRow(header).eachCell((cell) => {
      cell.font = { name: 'Calibri', size: 10, bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.headerColor ?? 'FFE8EEF5' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = border;
    });
    let grouped = false;
    for (const r of rows) {
      if (!Array.isArray(r)) {
        grouped = true;
        const row = ws.addRow([r.group]);
        ws.mergeCells(row.number, 1, row.number, header.length);
        for (let c = 1; c <= header.length; c++) {
          const cell = row.getCell(c);
          cell.border = border;
          if (r.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: r.fill } };
        }
        const cell = row.getCell(1);
        cell.font = { name: 'Calibri', size: 10, bold: true };
        cell.alignment = { vertical: 'middle', horizontal: 'left', indent: r.depth * 2 };
        continue;
      }
      const row = ws.addRow(r.map((v) => (isNumber(v) ? Number(v) : v)));
      r.forEach((v, i) => {
        widths[i] = Math.max(widths[i] ?? 0, longest(v));
        const cell = row.getCell(i + 1);
        cell.font = { name: 'Calibri', size: 10 };
        cell.border = border;
        cell.alignment = { vertical: 'top', horizontal: isNumber(v) ? 'center' : 'left', wrapText: false };
        const fmt = sheet.numberFormats?.[i];
        if (fmt && isNumber(v)) cell.numFmt = fmt;
      });
    }
    widths.forEach((w, i) => (ws.getColumn(i + 1).width = Math.min(70, Math.max(8, w + 2))));
    if (!grouped) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: header.length } };
  }
  wb.views = [{ x: 0, y: 0, width: 12000, height: 20000, firstSheet: 0, activeTab: 0, visibility: 'visible' }];
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

/** Width in characters of the longest line of a cell text. */
function longest(v: string): number {
  return v.split(/\r?\n/).reduce((n, line) => Math.max(n, line.length), 0);
}
