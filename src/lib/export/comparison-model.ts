import type { Comparison, ComparisonLine, LineDiff } from '../../../shared/schemas/comparison.js';

export interface ComparisonExportOptions {
  /** Vendor table: status, submission, completion, pending mandatory fields. */
  summary: boolean;
  /** Which comparison lines to include. */
  lines: 'all' | 'differences' | 'none';
  /** A list of every field a compared vendor has not answered. */
  pending: boolean;
}

export const STATUS_TEXT: Record<string, string> = { NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', SUBMITTED: 'Submitted', REOPENED: 'Changes requested', ACCEPTED: 'Approved' };

export const diffLabel = (d: LineDiff): string => (d === 'different' ? 'Different' : d === 'partial' ? 'Not answered by all' : d === 'same' ? 'Same' : 'Not answered');

export const lineItem = (l: ComparisonLine): string => (l.context.length ? l.context.map((c) => String(c.value)).join(' / ') : `Row ${l.row}`);

export interface PendingRow {
  vendorName: string;
  workbookCode: string;
  sheetName: string;
  row: number;
  item: string;
  field: string;
  mandatory: boolean;
}

/** Every unanswered field per vendor (mandatory ones first within a vendor). */
export function comparisonPending(cmp: Comparison): PendingRow[] {
  const out: PendingRow[] = [];
  cmp.vendors.forEach((v, i) => {
    const mine: PendingRow[] = [];
    for (const l of cmp.lines) {
      if (l.values[i] === null) mine.push({ vendorName: v.vendorName, workbookCode: v.workbookCode, sheetName: l.sheetName, row: l.row, item: lineItem(l), field: l.field, mandatory: l.required });
    }
    mine.sort((a, b) => Number(b.mandatory) - Number(a.mandatory));
    out.push(...mine);
  });
  return out;
}
