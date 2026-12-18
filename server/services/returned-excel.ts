import { vendorize } from '../../shared/vendor-name.js';
import { isHeadingEcho } from '../../shared/heading-echo.js';
import type { CellScalar } from '../../shared/cell-values.js';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { ReturnedExcelInput, ReturnedExcelReport, ReturnedIssue } from '../../shared/schemas/returned-excel.js';
import { effectiveCellAccess, type SaveVendorResponsesInput, type VendorSheetDocument } from '../../shared/sheet-document.js';
import { assertTestCodeForChange } from '../config/test-records.js';
import type { Database } from '../db/client.js';
import { vendorWorkbooks, vendors } from '../db/schema/index.js';
import { eq } from 'drizzle-orm';
import { conflict, notFound, validationFailed } from '../http/errors.js';
import type { AuditMeta } from './admin.js';
import { recordActivity } from './audit.js';
import { getVendorSheetDocument, listSheetsFor, submitVendorWorkbookByAdmin } from './vendor-sheets.js';
import { saveAdminVendorResponses } from './vendor-review.js';

/*
 * A vendor who works on the Excel file outside the app returns it by e-mail; the Admin uploads it for that vendor's workbook.
 * The file is checked against what was sent (the vendor's view of the master): deleted or added rows and changed locked cells
 * are reported, and only the answers the vendor was allowed to give are imported. Nothing is imported without `apply`.
 */

const MAX_ISSUES = 300;
const MAX_MESSAGE_LINES = 40;

/** Same text for the same content, whatever Excel did to it (numbers as text, trailing spaces, line breaks). */
function norm(v: CellScalar | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(Number(v.toPrecision(12)));
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  const t = v.replace(/\r\n?/g, '\n').trim();
  if (t !== '' && /^-?\d+(\.\d+)?$/.test(t)) return String(Number(Number(t).toPrecision(12)));
  return t;
}
const empty = (v: CellScalar | undefined) => norm(v) === '';

/**
 * Matches the rows of the file with the rows of the master by their locked content (no ids are written into the file).
 * Equal rows are anchors (found with a longest-common-subsequence over the part that differs); between two anchors the left-over
 * rows are paired in order when they still share at least half of their locked content (an edited row), otherwise they are
 * reported as deleted / added. Rows without any locked content only match the row at the same position.
 */
export function alignRows(docKeys: string[][], fileKeys: string[][], filePos: number[]): { fileToDoc: (number | null)[] } {
  const n = docKeys.length;
  const m = fileKeys.length;
  const sig = (k: string[]) => JSON.stringify(k);
  const dSig = docKeys.map(sig);
  const fSig = fileKeys.map(sig);
  const blank = sig(docKeys[0]?.map(() => '') ?? []);
  const same = (i: number, j: number) => dSig[i] === fSig[j] && (dSig[i] !== blank || filePos[j] === i);
  const fileToDoc: (number | null)[] = new Array(m).fill(null);
  const anchored = (i: number, j: number) => {
    fileToDoc[j] = i;
  };
  let lo = 0;
  while (lo < n && lo < m && same(lo, lo)) {
    anchored(lo, lo);
    lo++;
  }
  let hiD = n - 1;
  let hiF = m - 1;
  while (hiD >= lo && hiF >= lo && same(hiD, hiF)) {
    anchored(hiD, hiF);
    hiD--;
    hiF--;
  }
  const dn = hiD - lo + 1;
  const fn = hiF - lo + 1;
  const anchors: [number, number][] = [];
  if (dn > 0 && fn > 0 && dn * fn <= 4_000_000) {
    const w = fn + 1;
    const t = new Uint16Array((dn + 1) * w);
    for (let i = dn - 1; i >= 0; i--) for (let j = fn - 1; j >= 0; j--) t[i * w + j] = same(lo + i, lo + j) ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
    let i = 0;
    let j = 0;
    while (i < dn && j < fn) {
      if (same(lo + i, lo + j) && t[i * w + j] === t[(i + 1) * w + j + 1]! + 1) anchors.push([lo + i++, lo + j++]);
      else if (t[(i + 1) * w + j]! >= t[i * w + j + 1]!) i++;
      else j++;
    }
  }
  for (const [i, j] of anchors) anchored(i, j);
  // pair the left-overs between anchors
  const sorted = [...anchors, [hiD + 1, hiF + 1] as [number, number]];
  let pi = lo;
  let pj = lo;
  const share = (i: number, j: number) => {
    const a = docKeys[i]!;
    const b = fileKeys[j]!;
    const used = a.filter((x, k) => x !== '' || b[k] !== '').length;
    const close = (x: string, y: string) => {
      if (x === '' || y === '') return false;
      if (x === y || x.includes(y) || y.includes(x)) return true;
      let n = 0;
      while (n < x.length && n < y.length && x[n]!.toLowerCase() === y[n]!.toLowerCase()) n++;
      return n * 10 >= Math.min(x.length, y.length) * 6; // the same beginning: an edited text
    };
    const equal = a.filter((x, k) => close(x, b[k] ?? '')).length;
    return used > 0 && equal * 2 >= used;
  };
  for (const [ai, aj] of sorted) {
    const us: number[] = [];
    const vs: number[] = [];
    for (let i = pi; i < ai; i++) us.push(i);
    for (let j = pj; j < aj; j++) vs.push(j);
    let u = 0;
    for (const j of vs) {
      while (u < us.length && !share(us[u]!, j)) u++;
      if (u < us.length) fileToDoc[j] = us[u++]!;
    }
    pi = ai + 1;
    pj = aj + 1;
  }
  return { fileToDoc };
}

export async function checkReturnedExcel(db: Database, admin: SessionUser, vendorWorkbookId: string, input: ReturnedExcelInput, meta: AuditMeta): Promise<ReturnedExcelReport> {
  const [wb] = await db.select().from(vendorWorkbooks).where(eq(vendorWorkbooks.id, vendorWorkbookId)).limit(1);
  if (!wb) throw notFound();
  if (input.workbookId !== wb.id) throw conflict('This Excel file was made for a different vendor workbook. Upload it on that workbook instead.');
  if (input.apply) assertTestCodeForChange(wb.code, 'workbook');
  const [v] = await db.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, wb.vendorId)).limit(1);
  const vendorName = v?.name ?? '';

  const issues: ReturnedIssue[] = [];
  const add = (i: ReturnedIssue) => {
    if (issues.length < MAX_ISSUES) issues.push(i);
  };
  const report: ReturnedExcelReport = { checkedSheets: 0, rowsInFile: 0, rowsDeleted: 0, rowsAdded: 0, lockedChanged: 0, answersToImport: 0, answersImported: 0, submitted: false, filledOn: null, dateNote: null, issues, message: '' };
  const dateTexts: string[] = [];
  const edits: { sheetId: string; input: SaveVendorResponsesInput }[] = [];
  let vendorEditCount = 0; // answers in the vendor's own cells (the Admin column can be filled by an authorised JSW person at any time)

  const known = await listSheetsFor(db, wb.id);
  const inFile = new Map(input.sheets.map((s) => [s.sheetId, s]));
  for (const sheet of known) if (!inFile.has(sheet.id)) add({ kind: 'sheet_missing', sheet: sheet.name, text: `The worksheet "${sheet.name}" is missing from the file.` });
  const knownIds = new Set(known.map((k) => k.id));

  for (const fileSheet of input.sheets) {
    if (!knownIds.has(fileSheet.sheetId)) {
      add({ kind: 'sheet_unknown', sheet: '?', text: 'The file has a worksheet that is not part of this workbook; it was ignored.' });
      continue;
    }
    const doc: VendorSheetDocument = await getVendorSheetDocument(db, admin, wb.id, fileSheet.sheetId);
    const name = doc.name;
    report.checkedSheets++;
    const colIndexById = new Map(doc.columns.map((c, i) => [c.id, i]));
    for (const dc of fileSheet.dateCells ?? []) {
      const col = colIndexById.get(fileSheet.columnIds[dc.col] ?? '');
      if (col !== undefined && doc.columns[col]!.vendorComment) dateTexts.push(dc.text);
    }
    const cellByPos = new Map(doc.cells.map((c) => [`${c.r}|${c.c}`, c]));
    const seen = new Set<string>();
    const sheetEdits: SaveVendorResponsesInput['edits'] = [];
    const goneCols = new Set<string>();

    // The file carries no row ids: the rows are matched with the master by their locked (master-owned) content.
    const fileCols = fileSheet.columnIds.map((id) => colIndexById.get(id));
    const keyCols = [...new Set(fileCols.filter((c): c is number => c !== undefined && doc.columns[c]!.owner === 'MASTER' && !doc.columns[c]!.vendorComment && !doc.columns[c]!.adminReview))];
    const fileColOf = new Map<number, number>();
    fileCols.forEach((c, fc) => c !== undefined && fileColOf.set(c, fc));
    // The heading rows of the file say the vendor's name where the app's text says "vendor" (see vendorize); compare them the same way.
    const headRows = Math.max(1, doc.config.freezeRows || 0);
    const shownText = (r: number, v: CellScalar | undefined): CellScalar | undefined => (r < headRows && typeof v === 'string' ? vendorize(v, vendorName) : v);
    const docVal = (r: number, c: number): string => {
      const cell = cellByPos.get(`${r}|${c}`);
      return cell && !cell.f && !(typeof cell.v === 'string' && isHeadingEcho(cell.v)) ? norm(shownText(r, cell.v)) : '';
    };
    const docKey = (r: number): string[] => keyCols.map((c) => docVal(r, c));
    const fileKey = (vals: CellScalar[]): string[] => keyCols.map((c) => norm(vals[fileColOf.get(c)!] ?? null));
    // Columns inserted or deleted in Excel move everything: the title row no longer matches.
    {
      const docSigs = new Set(doc.rows.map((_, i) => JSON.stringify(docKey(i))));
      const blank = JSON.stringify(keyCols.map(() => ''));
      const fileSigs = fileSheet.rows.map((fr) => JSON.stringify(fileKey(fr.values))).filter((x) => x !== blank);
      const hits = fileSigs.filter((x) => docSigs.has(x)).length;
      if (fileSigs.length >= 4 && hits * 10 < fileSigs.length * 3) {
        add({ kind: 'columns_changed', sheet: name, text: `Columns were inserted, deleted or moved in "${name}" (the locked content no longer lines up with the master). This worksheet was not checked or imported.` });
        continue;
      }
    }
    const pairs = alignRows(doc.rows.map((_, i) => docKey(i)), fileSheet.rows.map((fr) => fileKey(fr.values)), fileSheet.rows.map((fr) => fr.excelRow - 1));

    for (const [j, fr] of fileSheet.rows.entries()) {
      report.rowsInFile++;
      const r = pairs.fileToDoc[j];
      if (r === undefined || r === null) {
        if (fr.values.some((x) => !empty(x))) {
          report.rowsAdded++;
          add({ kind: 'row_added', sheet: name, text: `"${name}", Excel row ${fr.excelRow}: a row was added (${preview(fr.values)}).` });
        }
        continue;
      }
      const row = doc.rows[r]!;
      seen.add(row.id);
      fileSheet.columnIds.forEach((colId, fileCol) => {
        const c = colIndexById.get(colId);
        if (c === undefined) {
          goneCols.add(colId);
          return;
        }
        const col = doc.columns[c]!;
        if (r === 0 && (col.vendorComment || col.adminReview)) return; // the title of an added column (with its date) is written by the app itself: not an answer, not a locked cell
        const cell = cellByPos.get(`${r}|${c}`);
        const access = effectiveCellAccess(col, row, cell?.p ?? null);
        const fileValue = fr.values[fileCol] ?? null;
        const now = cell && !(typeof cell.v === 'string' && isHeadingEcho(cell.v)) ? (shownText(r, cell.v) ?? null) : null;
        if (norm(fileValue) === norm(now)) return;
        // The Admin (JSW) column is meant to be written by an authorised JSW person, also on a file the vendor returned: it is imported, not reported as locked.
        if (!access.editable && !col.adminReview) {
          if (cell?.f && norm(fileValue) === '') return; // a formula result Excel left empty
          report.lockedChanged++;
          add({ kind: 'locked_changed', sheet: name, text: `"${name}", row ${r + 1}, column "${col.header || c + 1}": a locked cell was changed (was "${clip(now)}", now "${clip(fileValue)}").` });
          return;
        }
        if (!col.adminReview) vendorEditCount++;
        sheetEdits.push({ rowId: row.id, columnId: col.id, value: norm(fileValue) === '' ? null : fileValue, expectedVersion: cell?.ver ?? 0 });
      });
    }
    for (const [i, row] of doc.rows.entries()) {
      if (seen.has(row.id)) continue;
      // a master row that is completely empty is not worth a message
      if (!doc.cells.some((c) => c.r === i && !empty(c.v))) continue;
      report.rowsDeleted++;
      add({ kind: 'row_deleted', sheet: name, text: `"${name}", row ${i + 1}: this row is missing from the file (${rowLabel(doc, i)}).` });
    }
    if (goneCols.size) add({ kind: 'column_gone', sheet: name, text: `${goneCols.size} column(s) of "${name}" are no longer part of the master; their content was ignored.` });
    report.answersToImport += sheetEdits.length;
    if (sheetEdits.length) edits.push({ sheetId: fileSheet.sheetId, input: { edits: sheetEdits } });
  }

  const found = findFilledOn(dateTexts);
  report.filledOn = found.at;
  report.dateNote = found.note;
  if (input.apply) {
    if (input.markSubmitted && !input.filledOn) throw validationFailed([{ path: 'filledOn', message: 'Enter the date the vendor filled the file.' }]);
    if (vendorEditCount > 0 && (wb.status === 'SUBMITTED' || wb.status === 'ACCEPTED')) throw conflict('This workbook is already submitted or approved. Ask for changes first (Request changes), then upload the file again.');
    for (const e of edits) {
      for (let i = 0; i < e.input.edits.length; i += 1500) {
        const part = { edits: e.input.edits.slice(i, i + 1500) };
        const r = await saveAdminVendorResponses(db, admin, wb.id, e.sheetId, part, meta);
        report.answersImported += r.saved;
      }
    }
    if (input.markSubmitted) {
      await submitVendorWorkbookByAdmin(db, admin, wb.id, meta, new Date(input.filledOn!));
      report.submitted = true;
    }
    await recordActivity(db, { actorUserId: admin.id, actorRole: admin.role, action: 'vendor_workbook.excel_returned', entityType: 'vendor_workbook', entityId: wb.id, masterWorkbookId: wb.masterWorkbookId, metadata: { workbook: wb.code, imported: report.answersImported, rowsDeleted: report.rowsDeleted, rowsAdded: report.rowsAdded, lockedChanged: report.lockedChanged, submitted: report.submitted }, ...meta });
  }
  report.message = buildMessage(v?.name ?? 'Vendor', wb.code, report);
  return report;
}

const clip = (v: CellScalar | undefined) => {
  const t = norm(v).replace(/\s+/g, ' ');
  return t.length > 40 ? `${t.slice(0, 40)}…` : t;
};
const preview = (values: CellScalar[]) =>
  values
    .filter((x) => !empty(x))
    .slice(0, 3)
    .map((x) => `"${clip(x)}"`)
    .join(', ');
function rowLabel(doc: VendorSheetDocument, r: number): string {
  const first = doc.cells
    .filter((c) => c.r === r && !empty(c.v))
    .sort((a, b) => a.c - b.c)
    .slice(0, 2)
    .map((c) => `"${clip(c.v)}"`);
  return first.join(', ') || 'empty row';
}

/** Plain text for the Admin to paste into an e-mail to the vendor. Empty when nothing needs the vendor's attention. */
function buildMessage(vendor: string, code: string, rep: ReturnedExcelReport): string {
  const problems = rep.issues.filter((i) => i.kind === 'row_deleted' || i.kind === 'row_added' || i.kind === 'locked_changed' || i.kind === 'columns_changed' || i.kind === 'sheet_missing');
  if (!problems.length) return '';
  const lines = problems.slice(0, MAX_MESSAGE_LINES).map((i) => `- ${i.text}`);
  const more = problems.length > MAX_MESSAGE_LINES ? [`- ... and ${problems.length - MAX_MESSAGE_LINES} more.`] : [];
  return [
    `Dear ${vendor},`,
    '',
    `Thank you for returning the Excel file for ${code}. We compared it with the file we sent and found the following:`,
    '',
    ...lines,
    ...more,
    '',
    'Please do not add or delete rows or columns and do not change locked cells; fill in only the cells meant for you (and your comment column). Kindly correct the points above in the file we sent and return it again.',
    '',
    'Regards',
  ].join('\n');
}

/**
 * The date the vendor typed after "dt" in the header of their comment column: dd-mm-yy or dd-mm-yyyy, optionally with hh:mm (Indian time).
 * Anything else (empty, other order, text) is not guessed: the Admin is asked for the date.
 */
export function findFilledOn(texts: string[]): { at: string | null; note: string | null } {
  const found: string[] = [];
  for (const t of texts) {
    const m = /\bdt\b\.?:?\s*(.*)$/is.exec(t);
    const rest = (m?.[1] ?? '').trim();
    if (!rest) continue;
    const d = /^(\d{2})-(\d{2})-(\d{2}|\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(rest);
    if (!d) return { at: null, note: `The date in the comment column header ("${rest.slice(0, 30)}") is not in dd-mm-yy form.` };
    const year = d[3]!.length === 2 ? 2000 + Number(d[3]) : Number(d[3]);
    const [dd, mm] = [Number(d[1]), Number(d[2])];
    const [hh, mi, ss] = [Number(d[4] ?? 12), Number(d[5] ?? 0), Number(d[6] ?? 0)];
    const probe = new Date(Date.UTC(year, mm - 1, dd));
    if (mm < 1 || mm > 12 || probe.getUTCDate() !== dd || hh > 23 || mi > 59 || ss > 59) return { at: null, note: `The date in the comment column header ("${rest.slice(0, 30)}") is not a real date.` };
    found.push(`${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);
  }
  if (!found.length) return { at: null, note: 'The vendor did not write a date in the comment column header.' };
  return { at: found.sort().at(-1)!, note: null };
}
