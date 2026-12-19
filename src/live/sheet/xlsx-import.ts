import type { CellScalar } from '../../../shared/cell-values.js';
import {
  MAX_COLUMNS_PER_SHEET,
  MAX_ROWS_PER_SHEET,
  MAX_SHEETS_PER_WORKBOOK,
} from '../../../shared/schemas/master-workbook.js';
import { MAX_SHEET_CELLS, type CellSettings, type DocCell, type DocColumn, type DocRow, type SheetConfig, type ValidationRule } from '../../../shared/sheet-document.js';
import { MAX_IMAGES_PER_SHEET } from '../../../shared/sheet-images.js';
import { DEFAULT_COLUMN_WIDTH, type LoadedDocument } from './adapter.js';

/*
 * XLSX import (browser side). The file is parsed locally with ExcelJS (MIT), converted into the
 * same document model the editor and the server use, and shown in a preview BEFORE anything is
 * saved. Nothing is dropped silently: whatever cannot be represented is listed in the report, and
 * files over the limits are refused (never truncated).
 *
 * ExcelJS itself discards charts, pivot tables, images, macros, sparklines and so on without a
 * word, so a second pass reads the zip's part names (via JSZip) to detect and report them.
 */

/**
 * No fixed cap on the uploaded file (it is read in the browser). What the server accepts per request is limited by the
 * hosting plan (about 4.5 MB on Vercel Hobby); each worksheet is checked against this before anything is created.
 */
export const MAX_SHEET_REQUEST_BYTES = 4_400_000;
const MAX_UNCOMPRESSED_BYTES = 150 * 1024 * 1024;

export interface ImportIssue {
  sheet?: string;
  message: string;
}
/** A picture found in a worksheet (still the original bytes; it is shrunk when it is uploaded). */
export interface ImportedImage {
  bytes: Uint8Array;
  extension: string;
  /** 0-based cell the picture starts in, and the offset (pixels) inside that cell. */
  col: number;
  row: number;
  colOffset: number;
  rowOffset: number;
  /** Shown size in pixels (0 = not known: the picture's own size is used). */
  width: number;
  height: number;
  /** A picture that sat INSIDE a cell in Excel ("Place in cell"): it is shown fitted inside that cell (this is the cell's size in pixels). */
  fitCell?: { width: number; height: number };
}
export interface ImportedSheet {
  name: string;
  doc: LoadedDocument;
  /** Pictures that will be imported with this worksheet. */
  images: ImportedImage[];
  stats: { rows: number; columns: number; cells: number; formulas: number; merges: number; styledCells: number; dropdowns: number };
  /** Reasons this sheet cannot be imported as-is. A sheet with errors is excluded unless fixed. */
  errors: string[];
  /** Set when the sheet is hidden in Excel ('hidden', or 'veryHidden' = only visible from the macro editor). */
  hidden?: 'hidden' | 'veryHidden';
}
export interface ImportResult {
  fileName: string;
  sheets: ImportedSheet[];
  /** Blocking problems that apply to the whole file. */
  errors: ImportIssue[];
  /** Things that WERE imported but only approximately. */
  warnings: ImportIssue[];
  /** Features present in the file that cannot be imported at all. */
  unsupported: { feature: string; detail: string }[];
}

// ------------------------------------------------------------------ helpers
const colLetters = (n: number): string => {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};
const lettersToNum = (s: string) => [...s.toUpperCase()].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
function parseRef(ref: string): { r: number; c: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref.trim());
  return m ? { c: lettersToNum(m[1]!), r: Number(m[2]) } : null;
}
function parseRange(range: string): { r1: number; c1: number; r2: number; c2: number } | null {
  const [a, b] = range.split(':');
  const p1 = parseRef(a ?? '');
  const p2 = parseRef(b ?? a ?? '');
  return p1 && p2 ? { r1: Math.min(p1.r, p2.r), r2: Math.max(p1.r, p2.r), c1: Math.min(p1.c, p2.c), c2: Math.max(p1.c, p2.c) } : null;
}

const THEME = ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72'];
function tint(hex: string, t: number): string {
  const ch = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const out = ch.map((c) => Math.round(t > 0 ? c + (255 - c) * t : c * (1 + t)));
  return out.map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, '0')).join('');
}

interface XColor {
  argb?: string;
  theme?: number;
  tint?: number;
  indexed?: number;
}
let themeUsed = false;
function color(c: XColor | undefined): { rgb: string } | undefined {
  if (!c) return undefined;
  if (c.argb && /^[0-9A-Fa-f]{8}$/.test(c.argb)) return { rgb: `#${c.argb.slice(2)}` };
  if (typeof c.theme === 'number' && THEME[c.theme]) {
    // Theme 0/1 without a tint are just default white/black; only real theme colours are approximations.
    if (c.theme > 1 || c.tint) themeUsed = true;
    return { rgb: `#${c.tint ? tint(THEME[c.theme]!, c.tint) : THEME[c.theme]}` };
  }
  return undefined;
}

const BORDER: Record<string, number> = { thin: 1, hair: 2, dotted: 3, dashed: 4, dashDot: 5, dashDotDot: 6, double: 7, medium: 8, mediumDashed: 9, mediumDashDot: 10, mediumDashDotDot: 11, slantDashDot: 12, thick: 13 };
const H_ALIGN: Record<string, number> = { left: 1, center: 2, right: 3, justify: 4, fill: 1, centerContinuous: 2, distributed: 4 };
const V_ALIGN: Record<string, number> = { top: 1, middle: 2, bottom: 3, distributed: 2, justify: 2 };

/* eslint-disable @typescript-eslint/no-explicit-any */
function toUniverStyle(style: any, isDate: boolean): Record<string, unknown> | null {
  const out: Record<string, any> = {};
  const f = style?.font;
  out.ff = 'Calibri'; // every cell is Calibri 9, whatever the uploaded file says
  out.fs = 9;
  if (f) {
    if (f.bold) out.bl = 1;
    if (f.italic) out.it = 1;
    if (f.underline) out.ul = { s: 1 };
    if (f.strike) out.st = { s: 1 };
    const cl = color(f.color);
    if (cl && cl.rgb.toLowerCase() !== '#000000') out.cl = cl;
  }
  const fill = style?.fill;
  if (fill?.type === 'pattern' && fill.pattern === 'solid') {
    const bg = color(fill.fgColor);
    if (bg && bg.rgb.toLowerCase() !== '#ffffff') out.bg = bg;
  }
  const a = style?.alignment;
  if (a) {
    if (a.horizontal && H_ALIGN[a.horizontal]) out.ht = H_ALIGN[a.horizontal];
    if (a.vertical && V_ALIGN[a.vertical]) out.vt = V_ALIGN[a.vertical];
    if (a.wrapText) out.tb = 3;
  }
  const b = style?.border;
  if (b) {
    const bd: Record<string, any> = {};
    for (const [side, key] of [['top', 't'], ['bottom', 'b'], ['left', 'l'], ['right', 'r']] as const) {
      const e = b[side];
      if (e?.style && BORDER[e.style]) bd[key] = { s: BORDER[e.style], cl: color(e.color) ?? { rgb: '#000000' } };
    }
    if (Object.keys(bd).length) out.bd = bd;
  }
  const fmt = style?.numFmt;
  if (typeof fmt === 'string' && fmt !== 'General' && fmt !== '@') out.n = { pattern: fmt };
  else if (isDate) out.n = { pattern: 'yyyy-mm-dd' };
  return Object.keys(out).length ? out : null;
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const dateToSerial = (d: Date) => (d.getTime() - EXCEL_EPOCH) / 86_400_000;

/** Reads the zip's part names to find what ExcelJS cannot carry. */
export async function detectUnsupported(buffer: ArrayBuffer): Promise<{ unsupported: { feature: string; detail: string }[]; errors: string[] }> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);
  const names = Object.keys(zip.files);
  let total = 0;
  for (const f of Object.values(zip.files)) total += (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
  if (total > MAX_UNCOMPRESSED_BYTES) return { unsupported: [], errors: ['The file expands to an unusually large size and was refused for safety.'] };
  const count = (re: RegExp) => names.filter((n) => re.test(n)).length;
  const out: { feature: string; detail: string }[] = [];
  const add = (n: number, feature: string, detail: string) => n > 0 && out.push({ feature, detail: `${n} ${detail}` });
  add(count(/^xl\/charts\/chart\d*\.xml$/), 'Charts', 'chart(s) are not imported');
  add(count(/^xl\/pivotTables\/pivotTable\d*\.xml$/), 'Pivot tables', 'pivot table(s) are not imported (their last values stay as plain cells)');
  add(count(/^xl\/media\/[^/]+$/), 'Images', 'image(s) are not imported');
  add(count(/^xl\/slicers\//), 'Slicers', 'slicer(s) are not imported');
  add(count(/^xl\/(comments|threadedComments)\//) + count(/^xl\/comments\d*\.xml$/), 'Comments / notes', 'comment part(s) are not imported');
  add(count(/^xl\/vbaProject\.bin$/), 'Macros (VBA)', 'macro project is not imported and never executed');
  add(count(/^xl\/externalLinks\//), 'External links', 'link(s) to other workbooks are not imported; cached values are kept');
  add(count(/^xl\/tables\//), 'Excel tables', 'table definition(s) are imported as plain ranges (table styling and structured references are lost)');
  // A drawing layer that only holds pictures (or charts, reported above) is not a "shapes" problem: pictures are imported.
  let shapeLayers = 0;
  for (const n of names.filter((x) => /^xl\/drawings\/drawing\d*\.xml$/.test(x))) {
    const xml = await zip.file(n)!.async('string');
    if (/<(?:\w+:)?(?:sp|grpSp|cxnSp)[\s>]/.test(xml)) shapeLayers++;
  }
  add(shapeLayers, 'Shapes / text boxes', 'drawing layer(s) with shapes or text boxes are not imported');
  // Parts inside the sheet XML.
  let cf = 0;
  let spark = 0;
  let outline = 0;
  let protect = 0;
  for (const n of names.filter((x) => /^xl\/worksheets\/sheet\d+\.xml$/.test(x))) {
    const xml = await zip.file(n)!.async('string');
    cf += (xml.match(/<conditionalFormatting[\s>]/g) ?? []).length;
    spark += (xml.match(/<x14:sparklineGroup[\s>]/g) ?? []).length;
    outline += /outlineLevel(Row|Col)="[1-9]/.test(xml) ? 1 : 0;
    protect += /<sheetProtection[\s>]/.test(xml) ? 1 : 0;
  }
  add(cf, 'Conditional formatting', 'rule set(s) are not imported');
  add(spark, 'Sparklines', 'sparkline group(s) are not imported');
  add(outline, 'Row/column grouping', 'sheet(s) use grouping/outlines, which are not imported');
  add(protect, 'Sheet protection', 'sheet(s) have Excel protection, which is not imported (use the permission settings here instead)');
  return { unsupported: out, errors: [] };
}

function toRule(dv: any, resolveRange: (ref: string) => string[] | null): { rule: ValidationRule | null; note?: string } {
  const type = dv?.type as string | undefined;
  const f = (dv?.formulae ?? []) as unknown[];
  if (type === 'list') {
    const first = String(f[0] ?? '');
    if (first.startsWith('"') && first.endsWith('"')) {
      const options = first.slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean);
      return options.length && options.length <= 100 ? { rule: { type: 'list', options } } : { rule: null, note: 'dropdown list has no usable options or more than 100' };
    }
    const resolved = resolveRange(first);
    if (resolved?.length && resolved.length <= 100) return { rule: { type: 'list', options: resolved }, note: 'dropdown source range was copied as a fixed list' };
    return { rule: null, note: 'dropdown list source could not be resolved' };
  }
  if (type === 'whole' || type === 'decimal') {
    const [a, b] = [Number(f[0]), Number(f[1])];
    const op = dv.operator as string | undefined;
    const rule: ValidationRule = { type: 'number', ...(type === 'whole' ? { integer: true } : {}) };
    if (op === 'between' && Number.isFinite(a) && Number.isFinite(b)) Object.assign(rule, { min: a, max: b });
    else if (op === 'greaterThanOrEqual' && Number.isFinite(a)) Object.assign(rule, { min: a });
    else if (op === 'lessThanOrEqual' && Number.isFinite(a)) Object.assign(rule, { max: a });
    else if (op === 'greaterThan' && Number.isFinite(a)) Object.assign(rule, { min: a + (type === 'whole' ? 1 : 0.0000001) });
    else if (op === 'lessThan' && Number.isFinite(a)) Object.assign(rule, { max: a - (type === 'whole' ? 1 : 0.0000001) });
    else if (type !== 'whole') return { rule: null, note: `${type} validation with operator "${op ?? 'equal'}" is not supported` };
    return { rule };
  }
  if (type === 'textLength') {
    const [a, b] = [Number(f[0]), Number(f[1])];
    const op = dv.operator as string | undefined;
    if (op === 'between' && Number.isFinite(a) && Number.isFinite(b)) return { rule: { type: 'text', minLength: a, maxLength: Math.max(1, b) } };
    if (op === 'lessThanOrEqual' && Number.isFinite(a)) return { rule: { type: 'text', maxLength: Math.max(1, a) } };
    if (op === 'greaterThanOrEqual' && Number.isFinite(a)) return { rule: { type: 'text', minLength: a } };
    return { rule: null, note: 'text-length validation with this operator is not supported' };
  }
  return { rule: null, note: `"${type ?? 'custom'}" validation is not supported` };
}

const EMU_PER_PIXEL = 9525;

const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
const unescapeXml = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const colFromLetters = (letters: string) => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/**
 * Pictures placed INSIDE a cell (Excel 365 "Place in cell" / IMAGE()) are not drawings: the cell carries a value-metadata number (vm) that
 * leads, through xl/metadata.xml and xl/richData/*, to the picture file. ExcelJS ignores them, so they are read here from the package.
 * Returns, per worksheet name, the cell and the picture's bytes. Anything that does not follow the expected layout is simply skipped.
 */
export async function readInCellPictures(buffer: ArrayBuffer): Promise<Map<string, { col: number; row: number; file: string; bytes: Uint8Array; extension: string }[]>> {
  const out = new Map<string, { col: number; row: number; file: string; bytes: Uint8Array; extension: string }[]>();
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);
  const text = async (name: string) => (await zip.file(name)?.async('string')) ?? null;
  const metadata = await text('xl/metadata.xml');
  const rich = await text('xl/richData/rdrichvalue.xml');
  const structures = await text('xl/richData/rdrichvaluestructure.xml');
  const relList = await text('xl/richData/richValueRel.xml');
  const relRels = await text('xl/richData/_rels/richValueRel.xml.rels');
  if (!metadata || !rich || !structures || !relList || !relRels) return out;

  // vm (1-based) -> rich value number
  const typeNames = [...metadata.matchAll(/<metadataType\b[^>]*>/g)].map((m) => attr(m[0], 'name'));
  const richType = typeNames.indexOf('XLRICHVALUE') + 1;
  if (richType === 0) return out;
  const future = /<futureMetadata\b[^>]*name="XLRICHVALUE"[^>]*>([\s\S]*?)<\/futureMetadata>/.exec(metadata)?.[1] ?? '';
  const futureRv = [...future.matchAll(/<bk\b[\s\S]*?<\/bk>/g)].map((m) => Number(/<(?:\w+:)?rvb\b[^>]*\bi="(\d+)"/.exec(m[0])?.[1] ?? -1));
  const valueBlock = /<valueMetadata\b[^>]*>([\s\S]*?)<\/valueMetadata>/.exec(metadata)?.[1] ?? '';
  const vmToRich = [...valueBlock.matchAll(/<bk\b[\s\S]*?<\/bk>/g)].map((m) => {
    const rc = [...m[0].matchAll(/<rc\b[^>]*>/g)].map((r) => r[0]).find((r) => Number(attr(r, 't')) === richType);
    return rc ? (futureRv[Number(attr(rc, 'v'))] ?? -1) : -1;
  });

  // rich value -> index into the picture list
  const keysOfStructure = [...structures.matchAll(/<s\b[\s\S]*?<\/s>/g)].map((m) => [...m[0].matchAll(/<k\b[^>]*>/g)].map((k) => attr(k[0], 'n')));
  const values = [...rich.matchAll(/<rv\b([^>]*)>([\s\S]*?)<\/rv>/g)].map((m) => {
    const keys = keysOfStructure[Number(attr(m[1]!, 's') ?? -1)] ?? [];
    const at = keys.indexOf('_rvRel:LocalImageIdentifier');
    const vs = [...m[2]!.matchAll(/<v\b[^>]*>([^<]*)<\/v>/g)].map((v) => v[1]!);
    return at >= 0 && vs[at] !== undefined ? Number(vs[at]) : -1;
  });

  // picture list index -> file in xl/media
  const rIds = [...relList.matchAll(/<rel\b[^>]*>/g)].map((m) => /\br:id="([^"]*)"/.exec(m[0])?.[1] ?? attr(m[0], 'id'));
  const targets = new Map([...relRels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id') ?? '', attr(m[0], 'Target') ?? ''] as const));
  const fileOf = (n: number) => {
    const t = targets.get(rIds[n] ?? '');
    if (!t) return null;
    const parts = ('xl/richData/' + t).split('/');
    const stack: string[] = [];
    for (const part of parts) {
      if (part === '..') stack.pop();
      else if (part !== '.') stack.push(part);
    }
    return stack.join('/');
  };

  // worksheet name -> its xml part
  const workbook = await text('xl/workbook.xml');
  const wbRels = await text('xl/_rels/workbook.xml.rels');
  if (!workbook || !wbRels) return out;
  const sheetTargets = new Map([...wbRels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id') ?? '', attr(m[0], 'Target') ?? ''] as const));
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = unescapeXml(attr(m[0], 'name') ?? '');
    const target = sheetTargets.get(/\br:id="([^"]*)"/.exec(m[0])?.[1] ?? '');
    if (!name || !target) continue;
    const xml = await text(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    if (!xml) continue;
    for (const c of xml.matchAll(/<c\b[^>]*\bvm="(\d+)"[^>]*>/g)) {
      const ref = /\br="([A-Z]+)(\d+)"/.exec(c[0]);
      const file = fileOf(values[vmToRich[Number(c[1]) - 1] ?? -1] ?? -1);
      const entry = file ? zip.file(file) : null;
      if (!ref || !file || !entry) continue;
      const list = out.get(name) ?? [];
      list.push({ col: colFromLetters(ref[1]!), row: Number(ref[2]) - 1, file, bytes: await entry.async('uint8array'), extension: file.split('.').pop() ?? 'png' });
      out.set(name, list);
    }
  }
  return out;
}
/**
 * The pictures of one worksheet, with their position and size. Two-cell anchors (picture stretched between two cells) are measured with
 * Excel's own column widths and row heights, so the picture keeps the size it has in Excel.
 */
function readSheetImages(wb: any, ws: any): { images: ImportedImage[]; skipped: number; unreadable: number; mediaUsed: Set<number> } {
  const images: ImportedImage[] = [];
  const mediaUsed = new Set<number>();
  let skipped = 0;
  let unreadable = 0;
  const colPx = (c: number) => (ws.getColumn(c + 1).width ? Math.round(ws.getColumn(c + 1).width * 7 + 5) : 64);
  const rowPx = (r: number) => (ws.getRow(r + 1).height ? Math.round((ws.getRow(r + 1).height * 4) / 3) : 20);
  const found = (typeof ws.getImages === 'function' ? ws.getImages() : []) as { imageId: string | number; range: any }[];
  for (const img of found) {
    const media = wb.getImage?.(Number(img.imageId));
    const buf = media?.buffer as ArrayBuffer | Uint8Array | undefined;
    if (!buf || !img.range?.tl) {
      unreadable++;
      continue;
    }
    if (images.length >= MAX_IMAGES_PER_SHEET) {
      skipped++;
      continue;
    }
    mediaUsed.add(Number(img.imageId));
    const tl = img.range.tl;
    const col = Math.max(0, Math.floor(tl.nativeCol ?? tl.col ?? 0));
    const row = Math.max(0, Math.floor(tl.nativeRow ?? tl.row ?? 0));
    const colOffset = Math.max(0, Math.round((tl.nativeColOff ?? 0) / EMU_PER_PIXEL));
    const rowOffset = Math.max(0, Math.round((tl.nativeRowOff ?? 0) / EMU_PER_PIXEL));
    let width = 0;
    let height = 0;
    if (img.range.ext?.width && img.range.ext?.height) {
      width = Number(img.range.ext.width);
      height = Number(img.range.ext.height);
    } else if (img.range.br) {
      const br = img.range.br;
      const bc = Math.floor(br.nativeCol ?? br.col ?? col);
      const brw = Math.floor(br.nativeRow ?? br.row ?? row);
      for (let c = col; c < bc; c++) width += colPx(c);
      for (let r = row; r < brw; r++) height += rowPx(r);
      width += Math.round((br.nativeColOff ?? 0) / EMU_PER_PIXEL) - colOffset;
      height += Math.round((br.nativeRowOff ?? 0) / EMU_PER_PIXEL) - rowOffset;
    }
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    images.push({ bytes, extension: String(media.extension ?? 'png'), col, row, colOffset, rowOffset, width: width > 0 && height > 0 ? Math.round(width) : 0, height: width > 0 && height > 0 ? Math.round(height) : 0 });
  }
  return { images, skipped, unreadable, mediaUsed };
}

export async function parseWorkbook(buffer: ArrayBuffer, fileName: string, newId: () => string = () => crypto.randomUUID(), onProgress?: (message: string) => void): Promise<ImportResult> {
  themeUsed = false;
  const tell = async (message: string) => {
    onProgress?.(message);
    await new Promise((r) => setTimeout(r, 0)); // let the screen show it
  };
  const result: ImportResult = { fileName, sheets: [], errors: [], warnings: [], unsupported: [] };
  const head = new Uint8Array(buffer.slice(0, 4));
  if (!(head[0] === 0x50 && head[1] === 0x4b)) {
    result.errors.push({ message: 'This is not an .xlsx workbook (the file is not a valid Office Open XML package). Old .xls files must be re-saved as .xlsx.' });
    return result;
  }
  let detected;
  await tell('Checking the file…');
  try {
    detected = await detectUnsupported(buffer);
  } catch {
    result.errors.push({ message: 'The file could not be opened. It may be damaged or password-protected.' });
    return result;
  }
  if (detected.errors.length) {
    result.errors.push(...detected.errors.map((message) => ({ message })));
    return result;
  }
  result.unsupported.push(...detected.unsupported);

  await tell('Opening the workbook…');
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    result.errors.push({ message: 'The workbook could not be read. It may be damaged, password-protected or use an unsupported structure.' });
    return result;
  }
  const worksheets = wb.worksheets as any[];
  if (worksheets.length === 0) result.errors.push({ message: 'The workbook has no worksheets.' });
  if (worksheets.length > MAX_SHEETS_PER_WORKBOOK) result.errors.push({ message: `The workbook has ${worksheets.length} worksheets; at most ${MAX_SHEETS_PER_WORKBOOK} are supported.` });
  if ((wb.definedNames as any)?.model?.length) result.unsupported.push({ feature: 'Named ranges', detail: `${(wb.definedNames as any).model.length} defined name(s) are not imported; formulas that use them may show #NAME?` });
  if ((wb.properties as any)?.date1904) result.warnings.push({ message: 'The workbook uses the 1904 date system; dates may be shifted by four years.' });

  const usedNames = new Set<string>();
  const mediaReferenced = new Set<number>();
  // Pictures placed inside cells (not drawings): read from the package; a file that does not follow the layout just has none.
  const inCell = await readInCellPictures(buffer).catch(() => new Map<string, { col: number; row: number; file: string; bytes: Uint8Array; extension: string }[]>());
  const inCellFiles = new Map<string, number>();
  const toRead = worksheets.slice(0, MAX_SHEETS_PER_WORKBOOK);
  for (const [wsIndex, ws] of toRead.entries()) {
    await tell(`Reading worksheet ${wsIndex + 1} of ${toRead.length}: ${String(ws.name)}`);
    const errors: string[] = [];
    // The server trims names, so compare trimmed names (e.g. "Data" and "Data " would otherwise collide when saved).
    const base = String(ws.name).trim();
    let name = base.slice(0, 100) || 'Sheet';
    if (base.length > 100) result.warnings.push({ sheet: ws.name, message: 'The sheet name was shortened to 100 characters.' });
    for (let i = 2; usedNames.has(name.toLowerCase()); i++) name = `${(base || 'Sheet').slice(0, 94).trim()} (${i})`;
    usedNames.add(name.toLowerCase());
    if (ws.state && ws.state !== 'visible') result.warnings.push({ sheet: name, message: `The sheet is ${ws.state} in Excel; if you import it, it becomes a normal visible sheet.` });

    const rowCount = Math.max(ws.actualRowCount ? ws.rowCount : 0, 0);
    const colCount = Math.max(ws.actualColumnCount ? ws.columnCount : 0, 0);
    if (rowCount > MAX_ROWS_PER_SHEET) errors.push(`Has ${rowCount} rows; at most ${MAX_ROWS_PER_SHEET} are supported per sheet.`);
    if (colCount > MAX_COLUMNS_PER_SHEET) errors.push(`Has ${colCount} columns; at most ${MAX_COLUMNS_PER_SHEET} are supported per sheet.`);

    const columns: DocColumn[] = [];
    const rows: DocRow[] = [];
    const cells: DocCell[] = [];
    const styles: Record<string, Record<string, unknown>> = {};
    const styleKey = new Map<string, string>();
    const stats = { rows: 0, columns: 0, cells: 0, formulas: 0, merges: 0, styledCells: 0, dropdowns: 0 };
    let richText = 0;
    let hyperlinks = 0;
    let errorCells = 0;
    let notes = 0;
    let hiddenCols = 0;
    let hiddenRows = 0;

    if (!errors.length) {
      for (let c = 1; c <= colCount; c++) {
        const col = ws.getColumn(c);
        if (col.hidden) hiddenCols++;
        const w = col.width ? Math.round(col.width * 7 + 5) : DEFAULT_COLUMN_WIDTH;
        columns.push({ id: newId(), header: '', dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, width: Math.min(2000, Math.max(24, w)), choices: [], defaultValue: null, currency: null, validation: null });
      }
      for (let r = 1; r <= rowCount; r++) {
        const row = ws.getRow(r);
        if (row.hidden) hiddenRows++;
        rows.push({ id: newId(), height: row.height ? Math.min(1000, Math.max(10, Math.round((row.height * 4) / 3))) : null, vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false });
        if (!row.hasValues && !row.height && !(row as any)._cells?.some((x: any) => x?.style && Object.keys(x.style).length)) continue;
        row.eachCell({ includeEmpty: true }, (cell: any, cn: number) => {
          if (cn > colCount) return;
          const raw = cell.value;
          let v: CellScalar;
          let f: string | null = null;
          let isDate = false;
          if (raw === null || raw === undefined) v = null;
          else if (raw instanceof Date) {
            v = dateToSerial(raw);
            isDate = true;
          } else if (typeof raw === 'object') {
            const o = raw as any;
            if ('formula' in o || 'sharedFormula' in o) {
              const formula = cell.formula ?? o.formula;
              f = formula ? `=${String(formula).replace(/^=/, '')}` : null;
              const res = o.result;
              if (res instanceof Date) {
                v = dateToSerial(res);
                isDate = true;
              } else if (res && typeof res === 'object' && 'error' in res) {
                v = String(res.error);
                errorCells++;
              } else v = (res ?? null) as CellScalar;
              if (f) stats.formulas++;
            } else if (Array.isArray(o.richText)) {
              v = o.richText.map((x: any) => x.text).join('');
              richText++;
            } else if ('hyperlink' in o) {
              v = String(o.text ?? o.hyperlink);
              hyperlinks++;
            } else if ('error' in o) {
              v = String(o.error);
              errorCells++;
            } else v = String(raw);
          } else v = raw as CellScalar;
          if (typeof v === 'string' && v.length > 20_000) {
            errors.push(`Cell ${colLetters(cn)}${r} has more than 20,000 characters.`);
            v = v.slice(0, 20_000);
          }
          if (cell.note) notes++;
          const style = toUniverStyle(cell.style, isDate);
          let s: string | null = null;
          if (style) {
            const json = JSON.stringify(style);
            s = styleKey.get(json) ?? null;
            if (!s) {
              s = `s${styleKey.size + 1}`;
              styleKey.set(json, s);
              styles[s] = style;
            }
          }
          if (v === null && !f && !s) return;
          const out: DocCell = { r: r - 1, c: cn - 1, v };
          if (f) out.f = f;
          if (s) {
            out.s = s;
            stats.styledCells++;
          }
          cells.push(out);
        });
      }
      stats.rows = rows.length;
      stats.columns = columns.length;
      stats.cells = cells.length;
      if (cells.length > MAX_SHEET_CELLS) errors.push(`Has ${cells.length} non-empty cells; at most ${MAX_SHEET_CELLS} are supported per sheet.`);
    }

    // Merges
    const merges: SheetConfig['merges'] = [];
    for (const ref of ((ws.model?.merges ?? []) as string[])) {
      const m = parseRange(ref);
      if (m) merges.push({ r1: m.r1 - 1, r2: m.r2 - 1, c1: m.c1 - 1, c2: m.c2 - 1 });
    }
    stats.merges = merges.length;

    // Freeze panes
    const view = (ws.views?.[0] ?? {}) as any;
    const frozen = view.state === 'frozen';

    // Data validation -> dropdowns / rules (column-wide when it covers the whole column, otherwise per cell)
    const settingsByCell = new Map<string, CellSettings>();
    const dvModel = (ws.dataValidations?.model ?? {}) as Record<string, any>;
    const lookup = (ref: string): string[] | null => {
      const m = /^(?:'?([^'!]+)'?!)?(\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?)$/.exec(ref.trim());
      if (!m) return null;
      const target = m[1] ? (wb.getWorksheet(m[1]) as any) : ws;
      const rg = parseRange(m[2]!);
      if (!target || !rg) return null;
      const out: string[] = [];
      for (let r = rg.r1; r <= rg.r2; r++) for (let c = rg.c1; c <= rg.c2; c++) {
        const val = target.getCell(r, c).value;
        if (val !== null && val !== undefined && val !== '') out.push(String(typeof val === 'object' && 'result' in (val as object) ? (val as any).result : val));
      }
      return out;
    };
    const lastRow = Math.max(rows.length, 1);
    for (const [address, dv] of Object.entries(dvModel)) {
      const { rule, note } = toRule(dv, lookup);
      if (!rule) {
        result.warnings.push({ sheet: name, message: `Validation on ${address} was not imported: ${note ?? 'unsupported'}.` });
        continue;
      }
      if (note) result.warnings.push({ sheet: name, message: `Validation on ${address}: ${note}.` });
      for (const part of address.split(/[\s,]+/).filter(Boolean)) {
        const rg = parseRange(part);
        if (!rg || rg.c2 > columns.length) continue;
        const wholeColumn = rg.c1 === rg.c2 && rg.r1 <= 2 && rg.r2 >= lastRow;
        if (wholeColumn) {
          const col = columns[rg.c1 - 1]!;
          if (rule.type === 'list') {
            col.dataType = 'SELECT';
            col.choices = rule.options;
          } else col.validation = rule;
          stats.dropdowns += rule.type === 'list' ? 1 : 0;
        } else {
          for (let r = rg.r1; r <= Math.min(rg.r2, rows.length); r++) for (let c = rg.c1; c <= rg.c2; c++) {
            if (settingsByCell.size > 20_000) break;
            settingsByCell.set(`${r - 1}|${c - 1}`, { ...(settingsByCell.get(`${r - 1}|${c - 1}`) ?? {}), validation: rule });
          }
          stats.dropdowns += rule.type === 'list' ? 1 : 0;
        }
      }
    }
    if (settingsByCell.size) {
      const index = new Map(cells.map((c) => [`${c.r}|${c.c}`, c]));
      for (const [key, p] of settingsByCell) {
        const existing = index.get(key);
        if (existing) existing.p = p;
        else {
          const [r, c] = key.split('|').map(Number) as [number, number];
          cells.push({ r, c, v: null, p });
        }
      }
    }

    if (richText) result.warnings.push({ sheet: name, message: `${richText} cell(s) had mixed formatting inside the text; the text is kept, the per-word formatting is flattened.` });
    if (hyperlinks) result.warnings.push({ sheet: name, message: `${hyperlinks} hyperlink(s) were imported as their display text only.` });
    if (errorCells) result.warnings.push({ sheet: name, message: `${errorCells} cell(s) contain Excel errors (such as #N/A); they are imported as text.` });
    if (notes) result.warnings.push({ sheet: name, message: `${notes} cell comment(s) were not imported.` });
    if (hiddenCols) result.warnings.push({ sheet: name, message: `${hiddenCols} hidden column(s) are imported as visible columns.` });
    if (hiddenRows) result.warnings.push({ sheet: name, message: `${hiddenRows} hidden row(s) are imported as visible rows.` });
    if (stats.formulas) result.warnings.push({ sheet: name, message: `${stats.formulas} formula(s) were imported; Excel functions the editor does not know will show #NAME?.` });

    const pics = readSheetImages(wb, ws);
    pics.mediaUsed.forEach((m) => mediaReferenced.add(m));
    let inCellCount = 0;
    for (const p of inCell.get(String(ws.name)) ?? []) {
      if (pics.images.length >= MAX_IMAGES_PER_SHEET) {
        pics.skipped++;
        continue;
      }
      if (!inCellFiles.has(p.file)) inCellFiles.set(p.file, -1 - inCellFiles.size);
      mediaReferenced.add(inCellFiles.get(p.file)!);
      const colW = ws.getColumn(p.col + 1).width;
      const rowH = ws.getRow(p.row + 1).height;
      // Fitted inside the cell, leaving a pixel of cell border on every side so the grid lines stay visible around it.
      const fitCell = { width: Math.max(8, (colW ? Math.round(colW * 7 + 5) : 64) - 2), height: Math.max(8, (rowH ? Math.round((rowH * 4) / 3) : 20) - 2) };
      pics.images.push({ bytes: p.bytes, extension: p.extension, col: p.col, row: p.row, colOffset: 1, rowOffset: 1, width: 0, height: 0, fitCell });
      // Excel stores such a cell as the error #VALUE! next to the picture; other programs show that text, so it is not kept.
      const at = cells.findIndex((c) => c.r === p.row && c.c === p.col && typeof c.v === 'string' && /^#VALUE!?$/i.test(c.v));
      if (at >= 0) cells.splice(at, 1);
      inCellCount++;
    }
    if (pics.images.length) result.warnings.push({ sheet: name, message: `${pics.images.length} picture(s) will be imported. They are shrunk to keep the file small (longest side at most 1600 pixels). ${inCellCount ? `${inCellCount} of them sat inside a cell; each is fitted inside that cell. ` : ''}In the Admin workbook editor they can be moved, resized or deleted.` });
    if (pics.skipped) result.warnings.push({ sheet: name, message: `${pics.skipped} more picture(s) were not imported: a worksheet can hold at most ${MAX_IMAGES_PER_SHEET} pictures.` });
    if (pics.unreadable) result.warnings.push({ sheet: name, message: `${pics.unreadable} picture(s) could not be read and were not imported.` });

    result.sheets.push({
      name,
      images: pics.images,
      ...(ws.state === 'hidden' || ws.state === 'veryHidden' ? { hidden: ws.state as 'hidden' | 'veryHidden' } : {}),
      stats,
      errors,
      doc: {
        sheetId: '',
        name,
        revision: 0,
        columns,
        rows,
        cells,
        styles,
        config: { merges, freezeRows: frozen ? Math.max(0, view.ySplit ?? 0) : 0, freezeColumns: frozen ? Math.max(0, view.xSplit ?? 0) : 0 },
      },
    });
  }
  // Pictures that sit on a worksheet are imported (see readSheetImages); what is left of the "Images" notice are pictures that are not on a
  // worksheet grid (inside a cell, in a header / footer, or in a worksheet that was left out).
  const mediaTotal = result.unsupported.find((u) => u.feature === 'Images');
  if (mediaTotal) {
    result.unsupported = result.unsupported.filter((u) => u.feature !== 'Images');
    const total = Number(/^\d+/.exec(mediaTotal.detail)?.[0] ?? 0);
    const left = total - mediaReferenced.size;
    if (left > 0) result.unsupported.push({ feature: 'Images', detail: `${left} picture(s) are not placed on a worksheet grid (for example inside a cell or in a header) and are not imported` });
  }
  if (themeUsed) result.warnings.push({ message: 'Theme colours were converted using the default Office palette; custom themes may look slightly different.' });
  for (const sh of result.sheets) if (sh.errors.length) result.errors.push(...sh.errors.map((message) => ({ sheet: sh.name, message })));
  return result;
}
