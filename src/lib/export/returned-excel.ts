import type ExcelJSType from 'exceljs';
import type { CellScalar } from '../../../shared/cell-values.js';
import { MAX_RETURNED_ROWS, type ReturnedExcelInput } from '../../../shared/schemas/returned-excel.js';
import { BHQ_SHEET } from './xlsx.js';

/*
 * Reads a vendor's returned Excel file (made by this app, with the hidden ids) into the compact form the server checks.
 * Nothing is decided here: the server compares with the master and tells the Admin what changed.
 */

function scalarOf(v: ExcelJSType.CellValue): CellScalar {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as unknown as Record<string, unknown>;
    if ('result' in o) return scalarOf(o.result as ExcelJSType.CellValue);
    if ('richText' in o && Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join('');
    if ('text' in o) return String(o.text);
    return null;
  }
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  return v;
}

export type ParsedReturned = Omit<ReturnedExcelInput, 'apply' | 'markSubmitted'>;

/** Throws an Error with a plain message when the file was not made by this app. */
export async function parseReturnedExcel(buffer: ArrayBuffer): Promise<ParsedReturned> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw new Error('This is not a readable Excel (.xlsx) file.');
  }
  const meta = wb.getWorksheet(BHQ_SHEET);
  if (!meta) throw new Error('This file was not downloaded from this app (its hidden identification sheet is missing), so it cannot be checked against the master. Send the vendor the file from "Download excel for vendor" and ask for that file back.');
  const text = (r: number, c: number) => {
    const v = scalarOf(meta.getCell(r, c).value);
    return v === null ? '' : String(v);
  };
  if (text(1, 1) !== 'bhq') throw new Error('The identification sheet of this file is not readable.');
  const workbookId = text(1, 3);
  const sheetInfo = new Map<string, { name: string; idCol: number; columnIds: string[] }>();
  let indexName = ''; // the Index worksheet (named in the hidden sheet) holds no answers, so it is not one of the candidates
  meta.eachRow((_row, rn) => {
    if (rn === 1) return;
    const kind = text(rn, 1);
    if (kind === 'index') indexName = text(rn, 2);
    if (kind === 'sheet') sheetInfo.set(text(rn, 2), { name: text(rn, 3), idCol: Number(text(rn, 4)), columnIds: [] });
  });
  // columns, in index order
  meta.eachRow((_row, rn) => {
    if (text(rn, 1) !== 'col') return;
    const info = sheetInfo.get(text(rn, 2));
    if (info) info.columnIds[Number(text(rn, 3))] = text(rn, 4);
  });

  const sheets: ParsedReturned['sheets'] = [];
  const used = new Set<ExcelJSType.Worksheet>();
  const candidates = wb.worksheets.filter((w) => w.name !== BHQ_SHEET && !(indexName && w.name === indexName));
  const order = [...sheetInfo.keys()];
  for (const [sheetId, info] of sheetInfo) {
    // The worksheet is found by the name it was sent with; if that was changed in Excel, by its place among the worksheets.
    const ws = candidates.find((w) => !used.has(w) && w.name.trim().toLowerCase() === info.name.trim().toLowerCase()) ?? (candidates[order.indexOf(sheetId)] && !used.has(candidates[order.indexOf(sheetId)]!) ? candidates[order.indexOf(sheetId)] : undefined);
    if (!ws) continue; // the server reports a sheet it could not find
    used.add(ws);
    const rows: ParsedReturned['sheets'][number]['rows'] = [];
    const nCols = info.columnIds.length;
    ws.eachRow({ includeEmpty: false }, (row, rn) => {
      const values: CellScalar[] = [];
      for (let c = 0; c < nCols; c++) values.push(scalarOf(row.getCell(c + 1).value));
      if (values.every((v) => v === null || String(v).trim() === '')) return;
      rows.push({ excelRow: rn, rowId: null, values });
    });
    if (rows.length > MAX_RETURNED_ROWS) throw new Error(`The worksheet "${info.name}" has more than ${MAX_RETURNED_ROWS} rows.`);
    // the header area: any text with "dt" (the vendor's date in the comment column header)
    const dateCells: { col: number; text: string }[] = [];
    ws.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn > 8) return;
      for (let c = 0; c < nCols; c++) {
        const v = scalarOf(row.getCell(c + 1).value);
        if (typeof v === 'string' && /\bdt\b/i.test(v)) dateCells.push({ col: c, text: v.slice(0, 200) });
      }
    });
    sheets.push({ sheetId, columnIds: info.columnIds, dateCells, rows });
  }
  if (!sheets.length) throw new Error('No worksheet of this file could be matched to the master (their names and places do not match).');
  return { workbookId, sheets };
}
