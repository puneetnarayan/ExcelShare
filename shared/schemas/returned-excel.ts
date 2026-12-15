import { z } from 'zod';

const scalar = z.union([z.string().max(20_000), z.number().refine(Number.isFinite, 'Must be a finite number'), z.boolean(), z.null()]);

/*
 * A vendor's Excel file that came back by e-mail, read in the Admin's browser and sent here in a compact form.
 * The file holds no row ids: the server matches the rows with the master by their locked content. A very hidden sheet names the workbook, worksheets and columns.
 */
export const MAX_RETURNED_ROWS = 6000;

export const returnedSheetSchema = z.object({
  sheetId: z.uuid(),
  /** Column ids recorded in the file, by column position (the file's own list, not today's master). */
  columnIds: z.array(z.uuid()).max(500),
  /** Where the hidden id column was written, and where it is now: different = columns were inserted or deleted. */
  idColumnExpected: z.number().int().min(0).optional(),
  idColumnFound: z.number().int().min(0).optional(),
  /** Header texts that contain "dt" (the date the vendor typed in the comment column header), by column position. */
  dateCells: z.array(z.object({ col: z.number().int().min(0), text: z.string().max(200) })).max(60).optional(),
  rows: z
    .array(
      z.object({
        /** 1-based row number in the Excel sheet, for the report. */
        excelRow: z.number().int().min(1),
        /** Null: a row that has no hidden id (added by the vendor). */
        rowId: z.uuid().nullable().optional(),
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
  /** With markSubmitted: when the vendor filled the file (becomes the submission date). Required then. */
  filledOn: z.iso.datetime({ offset: true }).optional(),
});

/** Admin corrects the submission date later. */
export const submissionDateSchema = z.object({ filledOn: z.iso.datetime({ offset: true }) });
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
  /** The date found in the vendor's comment column header (ISO, Indian time), or null when it was not found or not in dd-mm-yy form. */
  filledOn: string | null;
  /** Why the date could not be read: shown so the Admin knows to type it. */
  dateNote: string | null;
  /** At most 300 lines; the counts above are complete. */
  issues: ReturnedIssue[];
  /** Ready to paste into an e-mail to the vendor; empty when the file is clean. */
  message: string;
}
