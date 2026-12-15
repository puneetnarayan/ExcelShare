import { z } from 'zod';

const scalar = z.union([z.string().max(20_000), z.number().refine(Number.isFinite, 'Must be a finite number'), z.boolean(), z.null()]);

/*
 * A vendor's Excel file that came back by e-mail, read in the Admin's browser and sent here in a compact form.
 * Rows are identified by the hidden ids the app wrote into the file it sent out (`bhq:<sheet id>:<row id>`).
 */
export const MAX_RETURNED_ROWS = 6000;

export const returnedSheetSchema = z.object({
  sheetId: z.uuid(),
  /** Column ids recorded in the file, by column position (the file's own list, not today's master). */
  columnIds: z.array(z.uuid()).max(500),
  /** Where the hidden id column was written, and where it is now: different = columns were inserted or deleted. */
  idColumnExpected: z.number().int().min(0),
  idColumnFound: z.number().int().min(0),
  rows: z
    .array(
      z.object({
        /** 1-based row number in the Excel sheet, for the report. */
        excelRow: z.number().int().min(1),
        /** Null: a row that has no hidden id (added by the vendor). */
        rowId: z.uuid().nullable(),
        values: z.array(scalar).max(500),
      }),
    )
    .max(MAX_RETURNED_ROWS),
});
export const returnedExcelSchema = z.object({
  /** The vendor workbook id written in the file. */
  workbookId: z.uuid(),
  sheets: z.array(returnedSheetSchema).min(1).max(100),
  /** false = only check and report; true = also import the answers the vendor was allowed to give. */
  apply: z.boolean(),
  /** With apply: also record the workbook as submitted, so the Admin can review it. */
  markSubmitted: z.boolean().optional(),
});
export type ReturnedExcelInput = z.infer<typeof returnedExcelSchema>;

export type ReturnedIssueKind = 'row_deleted' | 'row_added' | 'locked_changed' | 'columns_changed' | 'sheet_missing' | 'sheet_unknown' | 'column_gone';
export interface ReturnedIssue {
  kind: ReturnedIssueKind;
  sheet: string;
  /** Position in our master (1-based) or in the Excel file, as the text says. */
  text: string;
}
export interface ReturnedExcelReport {
  checkedSheets: number;
  rowsInFile: number;
  rowsDeleted: number;
  rowsAdded: number;
  lockedChanged: number;
  answersToImport: number;
  answersImported: number;
  submitted: boolean;
  /** At most 300 lines; the counts above are complete. */
  issues: ReturnedIssue[];
  /** Ready to paste into an e-mail to the vendor; empty when the file is clean. */
  message: string;
}
